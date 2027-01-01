import math
from vera.analysis.binary import entropy, inspect_binary, strings
from vera.store.store import Store


def test_entropy_known_distributions():
    assert entropy(b"") == 0
    assert entropy(b"\x00" * 4096) == 0
    assert math.isclose(entropy(bytes(range(256))), 8)


def test_ascii_and_utf16_offsets():
    found = strings(b"\x00hello\x00" + "wide text".encode("utf-16le"))
    assert any(s["value"] == "hello" and s["offset"] == "0x1" for s in found)
    assert any(s["value"] == "wide text" and s["encoding"] == "UTF-16LE" for s in found)


def test_real_elf_metadata(fixtures):
    for key in ["O0", "O2"]:
        result = inspect_binary(str(fixtures[key]))
        assert result["format"] == "ELF"
        assert result["bits"] == 64
        assert result["architecture"] == "X86_64"
        assert any(s["name"] == ".text" for s in result["sections"])
        assert any(f["name"] == "transform_byte" for f in result["functions"])
        assert any(s["value"] == "encflag.txt" for s in result["strings"])
        assert result["entrypoint"].startswith("0x")
        assert result["protections"]["NX"] is True


def test_real_pe_metadata(fixtures):
    if "PE" not in fixtures:
        import pytest

        pytest.skip("MinGW is unavailable")
    result = inspect_binary(str(fixtures["PE"]))
    assert result["format"] == "PE"
    assert result["bits"] == 64
    assert any("fwrite" in x["name"] for x in result["imports"])
    assert result["protections"]["ASLR compatible"] is True


def test_a_folder_with_cyrillic_letters_is_fine(fixtures, tmp_path):
    for sample in fixtures.values():
        copy = tmp_path / "Мои файлы" / sample.name
        copy.parent.mkdir(exist_ok=True)
        copy.write_bytes(sample.read_bytes())
        assert inspect_binary(str(copy))["sections"] == inspect_binary(str(sample))["sections"]


def test_artifact_names_and_cache_are_safe(tmp_path):
    store = Store(tmp_path)
    project = store.create_project("Research")
    binary = store.import_binary(project["id"], "../../evil.exe", b"abcd")
    assert binary["name"] == "evil.exe"
    assert store.path(binary["id"]).parent == tmp_path / "artifacts"
    assert store.path(binary["id"]).read_bytes() == b"abcd"
    store.cache(binary["sha256"], "../../cache-key", {"answer": "0xffffffffffffffff"})
    assert store.cached(binary["sha256"], "../../cache-key")["answer"] == "0xffffffffffffffff"
    reopened = Store(tmp_path)
    assert reopened.binary(binary["id"])["sha256"] == binary["sha256"]


def test_analysis_rebase_and_unbacked_bss(fixtures):
    from vera.analysis.binary import normalized_metadata

    raw = inspect_binary(str(fixtures["O0"]))
    mapped = normalized_metadata(raw, "0x100000")
    assert int(mapped["entrypoint"], 16) == int(raw["entrypoint"], 16) + 0x100000
    text = next(s for s in mapped["sections"] if s["name"] == ".text")
    assert int(text["address"], 16) >= 0x100000
    assert text["file_size"] > 0
    bss = next(s for s in mapped["sections"] if s["name"] == ".bss")
    assert bss["file_size"] == 0
    assert bss["entropy"] == 0
    debug = next(s for s in mapped["sections"] if s["name"] == ".debug_info")
    assert not debug["mapped"]
    assert debug["address"] == "0x0"
    assert raw["imagebase"] == "0x0"
