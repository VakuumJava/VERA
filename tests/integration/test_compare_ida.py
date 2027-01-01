"""Patch comparison and triage against real IDA listings."""

import subprocess
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from vera.app import app
from vera.config import ida_home

HEADERS = {"Authorization": "Bearer test-session-token-not-for-production"}

pytestmark = pytest.mark.skipif(ida_home() is None, reason="IDA Pro unavailable")


@pytest.fixture(scope="module")
def revisions(tmp_path_factory):
    root = tmp_path_factory.mktemp("patched")
    source = Path(__file__).parents[1] / "fixtures/patched.c"
    result = []
    for revision in (1, 2):
        path = root / f"patched-{revision}"
        subprocess.run(
            ["gcc", "-O1", "-fno-inline", f"-DREVISION={revision}", "-o", path, source], check=True
        )
        result.append(path)
    return result


def test_two_builds_are_matched_and_triaged(revisions):
    with TestClient(app, headers=HEADERS) as client:
        project = client.post("/api/projects", json={"name": "Patch"}).json()["id"]
        ids = []
        for path in revisions:
            with path.open("rb") as stream:
                response = client.post(
                    f"/api/projects/{project}/binaries", files={"file": (path.name, stream)}
                )
            assert response.status_code == 200, response.text
            ids.append(response.json()["binary"]["id"])
        deadline = time.monotonic() + 180
        while time.monotonic() < deadline:
            states = [client.get(f"/api/binaries/{i}").json()["status"] for i in ids]
            if all(s not in {"importing", "analyzing"} for s in states):
                break
            time.sleep(0.2)
        assert states == ["ready", "ready"]

        result = client.post(f"/api/binaries/{ids[0]}/compare", json={"other_id": ids[1]})
        assert result.status_code == 200, result.text
        rows = result.json()["rows"]
        by_name = {(r["left"] or r["right"])["name"]: r for r in rows}
        assert by_name["fnv"]["status"] == "identical"
        assert by_name["encode"]["status"] == "identical"
        assert by_name["check_limit"]["status"] == "changed"
        assert 0 < by_name["check_limit"]["similarity"] < 1
        assert by_name["legacy"]["status"] == "removed"
        assert by_name["audit"]["status"] == "added"
        assert client.post(f"/api/binaries/{ids[0]}/compare", json={"other_id": ids[0]}).status_code == 422

        report = client.get(f"/api/binaries/{ids[0]}/triage").json()
        constants = {(c["name"], c["function_name"]) for c in report["constants"]}
        assert ("Base64 alphabet", None) in constants
        assert ("FNV-1 32-bit offset basis", "fnv") in constants
        assert ("FNV 32-bit prime", "fnv") in constants
        alphabet = next(c for c in report["constants"] if c["name"] == "Base64 alphabet")
        assert alphabet["section"] == ".rodata" and alphabet["address"].startswith("0x")
        assert ("URL", "https://example.invalid/update") in {
            (s["kind"], s["value"]) for s in report["strings"]
        }
        assert {"fnv", "encode", "main"} <= {f["name"] for f in report["functions"]}
        assert not any(f["name"] == "_start" for f in report["functions"])

        view = client.get(f"/api/binaries/{ids[0]}/bytemap").json()
        assert view["total"] == revisions[0].stat().st_size
        part = client.get(f"/api/binaries/{ids[0]}/bytemap", params={"start": "0x0", "end": "0x40"}).json()
        assert part["end"] == "0x40"
        assert (
            client.get(
                f"/api/binaries/{ids[0]}/bytemap", params={"start": "0x0", "end": "0xffffffff"}
            ).status_code
            == 422
        )
