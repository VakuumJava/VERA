import asyncio
import time
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from vera import importing, runtime
from vera.app import app
from vera.config import TOKEN, ida_home
from vera.engines.pool import EnginePool
from vera.analysis.preparation import (
    REPORT_KEY,
    detail_key,
    listing_path,
    prepare_functions,
    prepared_report,
    search_pseudocode,
)
from vera.store.cache import ArtifactCache
from vera.store.store import Store

DIGEST = "a" * 64
SUMMARY = {
    "imagebase": "0x100000",
    "functions": [
        {"address": "0x100001", "name": "one", "external": False},
        {"address": "0x100002", "name": "two", "external": False},
        {"address": "0x100003", "name": "three", "external": True},
    ],
}


def listing(address):
    return {
        "address": address,
        "imagebase": SUMMARY["imagebase"],
        "pseudocode": "\n   /* 🦉 */ Name[1];\n\nreturn 1;\n",
        "instructions": [],
        "operations": [],
        "line_map": [],
        "cfg": {},
    }


def test_pass_checkpoints_skips_externals_retries_only_failed_and_invalidates_changed_files(tmp_path):
    cache = ArtifactCache(tmp_path)
    attempted, progress = [], []

    def partial(address):
        attempted.append(address)
        if address == "0x100001":
            raise ValueError("Unsupported entry")
        return listing(address)

    def notify(*args):
        progress.append(args)

    first = prepare_functions(cache, DIGEST, SUMMARY, partial, notify)
    assert first == dict(total=2, prepared=1, failed=1, external=1, reused=0, lines=2)
    assert attempted == ["0x100001", "0x100002"]
    assert progress[0] == (0, 2, 0, 0, "one")
    assert progress[-1] == (2, 2, 0, 1, "")
    assert prepared_report(cache, DIGEST, SUMMARY)["errors"] == {"0x100001": "Unsupported entry"}
    attempted.clear()
    report = prepare_functions(cache, DIGEST, SUMMARY, lambda a: attempted.append(a) or listing(a), notify)
    assert attempted == ["0x100001"]
    assert report == dict(total=2, prepared=2, failed=0, external=1, reused=1, lines=4)
    assert prepared_report(cache, DIGEST, SUMMARY)
    assert not prepared_report(cache, DIGEST, {**SUMMARY, "imagebase": "0x0"})
    path = cache.cache_path(DIGEST, detail_key("0x100001"))
    path.write_text("{")
    assert not prepared_report(cache, DIGEST, SUMMARY)
    assert prepare_functions(cache, DIGEST, SUMMARY, listing, notify)["reused"] == 1
    listing_path(cache, DIGEST).unlink()
    assert not prepared_report(cache, DIGEST, SUMMARY)
    assert prepare_functions(cache, DIGEST, SUMMARY, listing, notify)["reused"] == 2


def test_cancelled_pass_does_not_publish_a_half_index(tmp_path):
    cache = ArtifactCache(tmp_path)

    def interrupted(address):
        if address.endswith("2"):
            raise asyncio.CancelledError()
        return listing(address)

    with pytest.raises(asyncio.CancelledError):
        prepare_functions(cache, DIGEST, SUMMARY, interrupted, lambda *_: None)
    assert not listing_path(cache, DIGEST).exists()
    assert not list(tmp_path.rglob("*.part"))
    assert cache.cached(DIGEST, REPORT_KEY) is None
    assert cache.cached(DIGEST, detail_key("0x100001")) == listing("0x100001")
    assert prepare_functions(cache, DIGEST, SUMMARY, listing, lambda *_: None)["reused"] == 1


def test_search_is_literal_paged_and_uses_utf16_columns_without_guessing_addresses(tmp_path):
    cache = ArtifactCache(tmp_path)
    prepare_functions(cache, DIGEST, SUMMARY, listing, lambda *_: None)
    path = listing_path(cache, DIGEST)
    first = search_pseudocode(path, "name[1]", limit=1)
    (hit,) = first["items"]
    assert (hit["line"], hit["column"], hit["end_column"]) == (2, 13, 20)
    assert hit["address"] is None
    assert hit["function_address"] == "0x100001"
    assert first["next"]
    second = search_pseudocode(path, "NAME[1]", start=first["next"])
    assert [v["function_address"] for v in second["items"]] == ["0x100002"]
    assert second["next"] is None
    assert not search_pseudocode(path, ".*")["items"]
    with pytest.raises(ValueError, match="boundary"):
        search_pseudocode(path, "name", start="0x1")
    with pytest.raises(ValueError, match="outside"):
        search_pseudocode(path, "name", start="0xffffffffffffffff")


@pytest.fixture
def service(monkeypatch, tmp_path):
    isolated = Store(tmp_path)
    monkeypatch.setattr(runtime, "store", isolated)
    monkeypatch.setattr(runtime, "pool", EnginePool(isolated))
    with TestClient(app, headers={"Authorization": "Bearer " + TOKEN}) as client:
        project = client.post("/api/projects", json={"name": "Prepared listings"}).json()
        yield client, project["id"]


def wait_for(client, url, predicate, seconds=10):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        response = client.get(url)
        assert response.status_code == 200, response.text[:300]
        result = response.json()
        if predicate(result):
            return result
        time.sleep(0.1)
    pytest.fail(f"Timed out waiting for {url}: {str(result)[:300]}")


def finished(b):
    return b["status"] not in ("importing", "analyzing")


def test_busy_import_hides_results_rejects_duplicate_and_handles_cancel(service, monkeypatch):
    client, project = service
    item = runtime.store.import_binary(project, "fixture", b"mocked background job")
    runtime.store.cache(
        item["sha256"], "metadata", {"imagebase": "0x0", "entrypoint": "0x0", "sections": [], "strings": []}
    )
    url = "/api/binaries/" + item["id"]

    async def pending(path, command, *, on_progress, on_summary, root):
        await on_summary(SUMMARY)
        await on_progress(1, 2, 0, 0, "two")
        await asyncio.Event().wait()

    monkeypatch.setattr(importing, "compatible_ida", AsyncMock(return_value="9.5.261026"))
    monkeypatch.setattr(runtime.pool, "request_for_path", pending)
    job = client.post(url + "/analyze").json()
    jobs = wait_for(client, "/api/jobs", lambda j: j[0]["details"])
    assert jobs[0]["details"]["done"] == 1
    assert client.get(url).json()["metadata"] is None
    assert client.get("/api/projects/" + project).json()["binaries"][0]["metadata"] is None
    assert client.get(url + "/functions").status_code == 422
    assert client.get(url + "/functions/0x100001").status_code == 422
    assert client.post(url + "/analyze").status_code == 409
    assert client.post("/api/jobs/" + job["id"] + "/cancel").status_code == 200
    assert wait_for(client, url, finished)["status"] == "cancelled"
    runtime.store.save_job_metadata(job["id"], {"late": True})
    assert runtime.store.binary(item["id"])["metadata"]["entrypoint"] == "0x0"
    assert not runtime.store.update_job(job["id"], "running", "late", 30)
    assert client.get("/api/jobs").json()[0]["status"] == "cancelled"
    monkeypatch.setattr(importing, "compatible_ida", AsyncMock(return_value=None))
    assert client.post(url + "/analyze").status_code == 200
    unavailable = wait_for(client, url, finished)
    assert unavailable["status"] == "partial" and "unavailable" in unavailable["error"]


def test_legacy_ready_rebuild_partial_and_saved_failure_detail(service, monkeypatch):
    client, project = service
    item = runtime.store.import_binary(project, "fixture", b"mock partial pass")
    digest = item["sha256"]
    url = "/api/binaries/" + item["id"]
    meta = {"imagebase": "0x0", "entrypoint": "0x0", "sections": [], "strings": []}
    runtime.store.update_binary(item["id"], "ready", meta)
    runtime.store.cache(digest, "metadata", meta)
    runtime.store.cache(digest, "functions", SUMMARY)
    assert client.get(url).json()["needs_preparation"]

    async def partial(path, command, *, on_progress, on_summary, root):
        await on_summary(SUMMARY)
        return prepare_functions(
            runtime.store, digest, SUMMARY, lambda a: listing(a) if a.endswith("2") else None, lambda *_: None
        )

    monkeypatch.setattr(importing, "compatible_ida", AsyncMock(return_value="9.5.261026"))
    monkeypatch.setattr(runtime.pool, "request_for_path", partial)
    client.post(url + "/analyze").raise_for_status()
    result = wait_for(client, url, finished)
    assert not result["needs_preparation"]
    assert result["status"] == "partial" and result["preparation"]["failed"] == 1
    assert "no complete listing" in client.get(url + "/functions").json()[0]["decompile_error"]
    assert client.get(url + "/functions/0x100002").json()["pseudocode"]
    error = client.get(url + "/functions/0x100001")
    assert error.status_code == 422 and "Retry analysis" in error.json()["detail"]


@pytest.mark.skipif(ida_home() is None, reason="IDA not installed")
def test_real_gated_import_all_listings_warm_duplicate_and_project_names(service, fixtures, monkeypatch):
    client, project = service
    data = fixtures["O0"].read_bytes()
    endpoint = f"/api/projects/{project}/binaries"

    def upload():
        response = client.post(endpoint, files={"file": ("fixture.elf", data)})
        response.raise_for_status()
        return "/api/binaries/" + response.json()["binary"]["id"]

    url, duplicate = upload(), upload()
    result = wait_for(client, url, finished, 240)
    assert result["status"] == "ready", result["error"]
    assert wait_for(client, duplicate, finished, 240)["status"] == "ready"
    rows = [f for f in client.get(url + "/functions").json() if not f["external"]]
    count = len(rows)
    assert count and result["preparation"]["prepared"] == count
    assert sorted(j["details"]["reused"] for j in client.get("/api/jobs").json()) == [0, count]
    assert len(runtime.pool.sessions) == 1
    blocked = AsyncMock(side_effect=AssertionError("Warm lookup attempted to start IDA"))
    monkeypatch.setattr(runtime.pool, "request_for_path", blocked)
    for f in rows:
        detail = client.get(url + "/functions/" + f["address"]).json()
        assert detail["address"] == f["address"] and detail["pseudocode"].strip()
    main = next(f for f in rows if f["name"] == "main")
    annotation = {"address": main["address"], "name": "custom_entry", "comment": "", "bookmark": False}
    client.put(url + "/annotations", json=annotation).raise_for_status()
    for location, name in ((url, "custom_entry"), (duplicate, "main")):
        page = client.post(location + "/search", json={"kind": "pseudocode", "query": "MAIN"}).json()
        hit = next(h for h in page["items"] if h["function_address"] == main["address"])
        assert hit["function_name"] == name
        raw = client.get(location + "/functions/" + main["address"]).json()["pseudocode"]
        assert raw.splitlines()[hit["line"] - 1][hit["column"] - 1 : hit["end_column"] - 1] == "main"
    assert wait_for(client, upload(), finished)["status"] == "ready"
    blocked.assert_not_called()


STUCK = "0x100001"


def stuck_worker(connection, path, project_dir, install_dir, current):
    """Stands in for IDA: the first entry never returns."""
    connection.send({"ok": True, "result": SUMMARY})
    request = connection.recv()
    root = Path(request["root"])

    def decompile(address):
        current.value = address.encode()
        with (root / "attempts").open("a") as log:
            log.write(address + "\n")
        if address == STUCK:
            time.sleep(60)
        return listing(address)

    report = prepare_functions(
        ArtifactCache(root),
        DIGEST,
        SUMMARY,
        decompile,
        lambda *counts: connection.send({"ok": True, "result": {"preparing": counts}}),
        request.get("skip"),
    )
    connection.send({"ok": True, "result": report})
    connection.recv()


def test_an_endless_decompilation_does_not_hide_the_other_functions(tmp_path, monkeypatch):
    from vera.engines import pool

    monkeypatch.setattr(pool.ida_worker, "run", stuck_worker)
    monkeypatch.setattr(pool, "ida_home", lambda: tmp_path)
    monkeypatch.setattr(pool.IdaSession, "ENTRY_SECONDS", 4)
    session = pool.IdaSession(tmp_path / "sample", tmp_path / "ida")
    try:
        report = asyncio.run(session.request("prepare", root=str(tmp_path)))
    finally:
        session.close()
    assert report["prepared"] == 1
    assert report["failed"] == 1
    saved = prepared_report(ArtifactCache(tmp_path), DIGEST, SUMMARY)
    assert list(saved["errors"]) == [STUCK]
    assert "No result after 4 s" in saved["errors"][STUCK]
    # The stuck entry runs once. A second attempt would double the wait.
    assert (tmp_path / "attempts").read_text().split().count(STUCK) == 1
