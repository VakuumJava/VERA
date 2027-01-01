import pytest
from fastapi.testclient import TestClient

from vera import runtime
from vera.app import app
from vera.analysis.byte_search import parse_bytes, search_bytes
from vera.store.store import Store


@pytest.mark.parametrize("text", ["", "0x", "xyz", "ff 4", "11 2 2", "ff*", "01 ??", "-ff"])
def test_invalid_hex(text):
    with pytest.raises(ValueError):
        parse_bytes(text)


def test_overlapping_results(tmp_path):
    path = tmp_path / "data"
    path.write_bytes(b"AAABA")
    page = search_bytes(path, "4141", limit=1)
    assert page["items"][0]["offset"] == "0x0"
    assert page["items"][0]["length"] == 2
    assert page["scanned"] == 1
    rest = search_bytes(path, "0x41 41", page["next"])
    assert [m["offset"] for m in rest["items"]] == ["0x1"]
    assert rest["next"] is None
    assert rest["scanned"] == 4
    assert not search_bytes(path, "41 42 41 42")["items"]
    assert not search_bytes(path, "41 41", start="0x4")["items"]
    with pytest.raises(ValueError):
        search_bytes(path, "41", start="0xff")
    path.write_bytes(b"")
    assert not search_bytes(path, "00")["items"]


def test_file_search_works_before_ida(tmp_path, fixtures, monkeypatch):
    store = Store(tmp_path)
    project = store.create_project("Exact bytes")
    binary = store.import_binary(project["id"], "fixture", fixtures["O0"].read_bytes())
    monkeypatch.setattr(runtime, "store", store)
    with TestClient(app) as client:
        client.headers.update({"Authorization": "Bearer test-session-token-not-for-production"})
        url = f"/api/binaries/{binary['id']}/search"
        r = client.post(url, json={"kind": "bytes", "query": "7f 45 4C 46"})
        assert r.status_code == 200
        result = r.json()["items"][0]
        assert result["offset"] == "0x0" and result["address"] is None
        assert result["symbol"].startswith("·ELF")
        assert client.post(url, json={"kind": "bytes", "query": "7"}).status_code == 422
