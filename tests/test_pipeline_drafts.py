import json
import sqlite3

import pytest
from fastapi.testclient import TestClient
from vera.app import app
from vera.models import SavedPipeline, PipelineOrigin
from vera.store.pipelines import load_draft, save_draft, PipelineConflict
from vera.store.store import Store
from vera.store.portable import PortableProject, export_project, import_project

HEADERS = {"Authorization": "Bearer test-session-token-not-for-production"}


def test_legacy_sqlite_migration_preserves_recipe_and_prevents_lost_updates(tmp_path):
    with sqlite3.connect(tmp_path / "vera.sqlite3") as db:
        db.execute("CREATE TABLE pipelines(project_id TEXT PRIMARY KEY,payload TEXT NOT NULL)")
        db.execute(
            "INSERT INTO pipelines VALUES(?,?)",
            ("legacy", json.dumps({"operations": [], "data": "ab", "language": "python"})),
        )
    store = Store(tmp_path)
    with store.db() as db:
        assert db.execute("SELECT revision FROM pipelines WHERE project_id='legacy'").fetchone()[0] == 1
        assert (
            json.loads(db.execute("SELECT payload FROM pipelines WHERE project_id='legacy'").fetchone()[0])[
                "data"
            ]
            == "ab"
        )
        assert db.execute("SELECT version FROM migrations WHERE version=3").fetchone()
    project = store.create_project("Draft")
    assert load_draft(store, project["id"]) == {"revision": 0, "pipeline": None}
    recipe = SavedPipeline(operations=[{"op": "xor", "value": 83}], data="41")
    first = save_draft(store, project["id"], recipe, 0)
    assert first["revision"] == 1
    with pytest.raises(PipelineConflict):
        save_draft(store, project["id"], SavedPipeline(data="00", operations=[]), 0)
    assert load_draft(store, project["id"])["pipeline"]["data"] == "41"
    assert save_draft(store, project["id"], recipe, 1)["revision"] == 2


def test_draft_api_conflicts_and_references_are_not_proofs():
    with TestClient(app, headers=HEADERS) as client:
        project = client.post("/api/projects", json={"name": "Revision checks"}).json()["id"]
        path = f"/api/projects/{project}/pipeline-draft"
        recipe = {
            "operations": [{"op": "lookup", "table": []}],
            "data": "a",
            "table_text": ["0, 1, unfinished"],
        }
        result = client.put(path, json={"expected_revision": 0, "pipeline": recipe})
        assert result.status_code == 200
        assert result.json()["pipeline"]["table_text"] == ["0, 1, unfinished"]
        assert client.put(path, json={"expected_revision": 0, "pipeline": recipe}).status_code == 409
        origin = {
            "kind": "scalar",
            "binary_sha256": "0" * 64,
            "binary_name": "missing",
            "function_address": "0x1000",
            "function_name": "f",
            "verification": "proven",
        }
        recipe["origin"] = origin
        assert client.put(path, json={"expected_revision": 1, "pipeline": recipe}).status_code == 422
        del origin["verification"]
        assert client.post(f"/api/projects/{project}/pipeline-source", json=recipe).status_code == 422
        assert client.get("/api/projects/missing/pipeline-draft").status_code == 404


def test_portable_draft_keeps_raw_edits_and_hash_reference_without_trusting_proofs(tmp_path, fixtures):
    store = Store(tmp_path)
    project = store.create_project("Recovery")
    binary = store.import_binary(project["id"], "fixture.elf", fixtures["O0"].read_bytes())
    recipe = SavedPipeline(
        operations=[{"op": "lookup"}],
        table_text=["unfinished,"],
        origin=PipelineOrigin(
            kind="buffer",
            binary_sha256=binary["sha256"],
            binary_name=binary["name"],
            function_address="0x1000",
            function_name="example",
            operation_id="0x1000:1",
        ),
    )
    save_draft(store, project["id"], recipe, 0)
    portable = export_project(store, project["id"])
    assert portable["format"] == "vera-portable-project-v3"
    restored = import_project(store, PortableProject.model_validate(portable))
    draft = load_draft(store, restored["id"])
    assert draft["pipeline"]["origin"]["binary_sha256"] == restored["binaries"][0]["sha256"]
    assert draft["pipeline"]["table_text"] == ["unfinished,"]
    assert "verification" not in draft["pipeline"]["origin"]
    # Older portable projects remain readable.
    portable["format"] = "vera-portable-project-v1"
    portable["pipeline"] = {"operations": [], "data": "", "language": "python"}
    assert PortableProject.model_validate(portable).pipeline.data == ""


def test_concurrent_saves_accept_exactly_one_revision(tmp_path):
    from concurrent.futures import ThreadPoolExecutor

    store = Store(tmp_path)
    project = store.create_project("Concurrent")

    def write(data):
        try:
            return save_draft(store, project["id"], SavedPipeline(operations=[], data=data), 0)
        except PipelineConflict:
            return None

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(write, ["aa", "bb"]))
    assert sum(r is not None for r in results) == 1
    assert load_draft(store, project["id"])["revision"] == 1
