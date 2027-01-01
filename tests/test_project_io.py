import pytest
from vera.store.store import Store
from vera.models import Annotation
from vera.store.portable import PortableProject, export_project, import_project


def test_portable_project_round_trip_and_hash_validation(tmp_path, fixtures):
    store = Store(tmp_path)
    original = store.create_project("Research")
    binary = store.import_binary(original["id"], "fixture.elf", fixtures["O0"].read_bytes())
    store.annotate(binary["id"], Annotation(address="0x1234", comment="Evidence note", bookmark=True))
    payload = export_project(store, original["id"])
    restored = import_project(store, PortableProject.model_validate(payload))
    assert restored["id"] != original["id"]
    assert restored["binaries"][0]["sha256"] == binary["sha256"]
    assert store.annotations(restored["binaries"][0]["id"])[0]["comment"] == "Evidence note"
    payload["binaries"][0]["sha256"] = "0" * 64
    with pytest.raises(ValueError, match="SHA-256"):
        import_project(store, PortableProject.model_validate(payload))
    assert len(store.projects()) == 2
