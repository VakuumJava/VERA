import time
import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from vera.app import app

HEADERS = {"Authorization": "Bearer test-session-token-not-for-production"}


def test_idle_browser_disconnect_releases_event_stream_before_next_heartbeat():
    from vera.events import subscribers

    initial = len(subscribers)
    with TestClient(app, headers=HEADERS) as client:
        with client.websocket_connect("/api/events", headers=HEADERS) as socket:
            assert socket.receive_json()["type"] == "connected"
            assert len(subscribers) == initial + 1
            socket.close()
            deadline = time.monotonic() + 2
            while len(subscribers) != initial and time.monotonic() < deadline:
                time.sleep(0.01)
            assert len(subscribers) == initial


def test_shutdown_closes_active_event_stream(monkeypatch):
    monkeypatch.setattr(app.state, "request_shutdown", lambda: None, raising=False)
    with TestClient(app, headers=HEADERS) as client:
        with client.websocket_connect("/api/events", headers=HEADERS) as socket:
            assert socket.receive_json()["type"] == "connected"
            assert client.post("/api/shutdown").status_code == 200
            assert socket.receive_json()["type"] == "shutdown"
            with pytest.raises(WebSocketDisconnect) as stopped:
                socket.receive_json()
            assert stopped.value.code == 1001


def test_auth_origin_validation_and_crypto():
    with TestClient(app) as client:
        assert client.get("/api/projects").status_code == 401
        assert (
            client.get("/api/projects", headers={**HEADERS, "Origin": "https://attacker.invalid"}).status_code
            == 403
        )
        assert client.post("/api/projects", headers=HEADERS, json={"name": "   "}).status_code == 422
        response = client.post(
            "/api/crypto/run",
            headers=HEADERS,
            json={"operations": [{"op": "add", "value": 1}], "data": "ff", "language": "python"},
        )
        assert response.status_code == 200
        assert response.json()["forward"] == "00"
        assert response.json()["input_round_trip"]
        bad = client.post(
            "/api/crypto/run",
            headers=HEADERS,
            json={"operations": [{"op": "lookup", "table": [0] * 256}], "data": "ff"},
        )
        assert bad.status_code == 422


def test_real_import_metadata_and_hex(fixtures):
    with TestClient(app, headers=HEADERS) as client:
        project = client.post("/api/projects", json={"name": "API fixture"}).json()
        invalid = client.post(
            f"/api/projects/{project['id']}/binaries", files={"file": ("invalid", b"not a binary")}
        )
        assert invalid.status_code == 422
        response = client.post(
            f"/api/projects/{project['id']}/binaries",
            files={"file": ("../../test.elf", fixtures["O2"].read_bytes())},
        )
        assert response.status_code == 200
        binary = response.json()["binary"]
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            record = client.get(f"/api/binaries/{binary['id']}").json()
            if record["metadata"]:
                break
            time.sleep(0.2)
        assert record["metadata"]["format"] == "ELF", record
        assert record["name"] == "test.elf"
        compact = client.get(f"/api/projects/{project['id']}?compact=true").json()
        assert compact["binaries"][0]["metadata"] == {"format": "ELF"}
        full = client.get(f"/api/projects/{project['id']}").json()
        assert full["binaries"][0]["metadata"]["sections"] == record["metadata"]["sections"]
        content = client.get(f"/api/binaries/{binary['id']}/hex?offset=0&length=4").json()
        assert content["bytes"] == "7f454c46"
        assert client.get(f"/api/binaries/{binary['id']}/hex?offset=-1").status_code == 422
        assert client.get(f"/api/binaries/{binary['id']}/functions/not-an-address").status_code == 422
        annotation = {
            "address": "0xffffffffffffffff",
            "name": "alias",
            "comment": "research",
            "bookmark": True,
        }
        assert client.put(f"/api/binaries/{binary['id']}/annotations", json=annotation).status_code == 200
        assert (
            client.get(f"/api/binaries/{binary['id']}/annotations").json()[0]["address"]
            == "0xffffffffffffffff"
        )
        exported = client.get(f"/api/projects/{project['id']}/export").json()
        assert exported["project"]["binaries"][0]["sha256"] == binary["sha256"]
        jobs = client.get("/api/jobs").json()
        for job in jobs:
            if job["status"] in ["queued", "running"]:
                client.post(f"/api/jobs/{job['id']}/cancel")


@pytest.mark.parametrize("action", ["slice", "recover-buffer"])
def test_cancelled_analysis_cleans_up_pending_analysis(monkeypatch, action):
    import asyncio
    from fastapi import HTTPException
    from vera import listings
    from vera.api import functions
    from vera.models import SliceRequest

    async def scenario():
        stopped = asyncio.Event()

        async def pending_detail(*args):
            try:
                await asyncio.Event().wait()
            finally:
                stopped.set()

        class Disconnected:
            async def is_disconnected(self):
                return True

        monkeypatch.setattr(listings, "function_detail", pending_detail)
        with pytest.raises(HTTPException) as error:
            if action == "slice":
                await functions.slice_dependencies(
                    "binary", "0x1000", SliceRequest(operation_id="op"), Disconnected()
                )
            else:
                await functions.recover_buffer("binary", "0x1000", Disconnected())
        assert error.value.status_code == 499
        assert stopped.is_set(), "Cancellation must unwind and await the analysis task"

    asyncio.run(scenario())
