"""Byte edits, instruction changes and signatures. None of them needs IDA."""

import json
import re
import sys

import capstone
import keystone
import pytest
from fastapi.testclient import TestClient

from vera import runtime
from vera.app import app
from vera.editing import machine, patches, pattern, report
from vera.analysis.binary import inspect_binary
from vera.analysis.byte_search import search_bytes
from vera.store.portable import PortableProject, export_project, import_project
from vera.store.store import Store

HEADERS = {"Authorization": "Bearer test-session-token-not-for-production"}


def reader(data):
    return lambda offset, length: data[offset : offset + length]


def test_runs_merge_split_and_vanish_with_the_original_value():
    data = bytes(range(32))
    runs, undo = patches.edit([], [(4, b"\xff" * 4)], len(data), reader(data))
    assert runs == [(4, b"\xff" * 4)] and undo == [(4, data[4:8])]
    runs, _ = patches.edit(runs, [(8, b"\xee")], len(data), reader(data))
    assert runs == [(4, b"\xff\xff\xff\xff\xee")]
    runs, undo = patches.edit(runs, [(5, data[5:7])], len(data), reader(data))
    assert runs == [(4, b"\xff"), (7, b"\xff\xee")]
    assert undo == [(5, b"\xff\xff")]
    runs, _ = patches.edit(runs, undo, len(data), reader(data))
    assert runs == [(4, b"\xff\xff\xff\xff\xee")]
    assert patches.overlay(data[6:10], 6, runs) == b"\xff\xff\xee\x09"
    runs, _ = patches.edit(runs, [(0, data)], len(data), reader(data))
    assert runs == []


def test_undo_of_several_overlapping_edits_restores_the_state():
    data = bytes(64)
    start, _ = patches.edit([], [(10, b"abc")], 64, reader(data))
    after, undo = patches.edit(start, [(8, b"1234"), (9, b"zz"), (30, b"q")], 64, reader(data))
    assert after != start
    assert patches.edit(after, undo, 64, reader(data))[0] == start


def test_patches_never_grow_the_file_or_exceed_the_limit():
    data = bytes(600_000)
    with pytest.raises(ValueError, match="cannot grow"):
        patches.edit([], [(599_999, b"ab")], len(data), reader(data))
    with pytest.raises(ValueError, match="256 KiB"):
        patches.edit([], [(0, b"\x01" * (patches.MAX_CHANGED + 1))], len(data), reader(data))


def code_image(tmp_path, code, architecture="X86_64", tail=b""):
    path = tmp_path / "code.bin"
    path.write_bytes(b"\0" * 64 + code + tail)
    size = len(code) + len(tail)
    section = {
        "name": ".text",
        "address": "0x401000",
        "offset": "0x40",
        "size": size,
        "file_size": size,
        "mapped": True,
        "flags": "EXECINSTR",
    }
    return {"path": str(path), "sections": [section], "runs": [], "architecture": architecture}


def assembled(text, address=0x401000, arch=keystone.KS_ARCH_X86, mode=keystone.KS_MODE_64):
    return bytes(keystone.Ks(arch, mode).asm(text, address)[0])


@pytest.mark.parametrize(
    "text,label,expected",
    [
        ("je 0x401010", "Always jump", "jmp 0x401010"),
        ("je 0x401010", "Invert the condition", "jne 0x401010"),
        ("jg 0x402000", "Always jump", "nop; jmp 0x402000"),
        ("jg 0x402000", "Invert the condition", "jle 0x402000"),
        ("call 0x402000", "Skip the call, result 1", "mov eax, 1"),
        ("mov rax, qword ptr [rbp - 8]", "Remove", "nop; nop; nop; nop"),
    ],
)
def test_x86_options_keep_the_target_and_the_length(tmp_path, text, label, expected):
    code = assembled(text)
    image = code_image(tmp_path, code, tail=b"\xc3" * 16)
    result = machine.options(**image, address=0x401000)
    option = next(o for o in result["options"] if o["label"] == label)
    assert "; ".join(row["text"] for row in option["listing"]) == expected
    assert len(bytes.fromhex(option["bytes"])) == len(code)
    assert [row["text"] for row in option["replaces"]] == [text]


def test_arm64_options_are_decoded_again(tmp_path):
    arm = {"arch": keystone.KS_ARCH_ARM64, "mode": keystone.KS_MODE_LITTLE_ENDIAN}
    for text, inverted in (
        ("b.eq #0x401040", "b.ne #0x401040"),
        ("cbz x3, #0x401040", "cbnz x3, #0x401040"),
        ("tbnz w3, #2, #0x401040", "tbz w3, #2, #0x401040"),
        ("b.lt #0x400f00", "b.ge #0x400f00"),
    ):
        image = code_image(tmp_path, assembled(text, **arm), "AARCH64", tail=machine.ARM64_NOP * 4)
        found = {o["id"]: o for o in machine.options(**image, address=0x401000)["options"]}
        assert found["invert"]["listing"][0]["text"] == inverted
        assert found["nop"]["listing"][0]["text"] == "nop"
        if text.startswith("b."):
            assert found["always"]["listing"][0]["text"] == "b " + text.split()[1]


def test_function_entry_offers_an_early_return(tmp_path):
    image = code_image(tmp_path, assembled("push rbp; mov rbp, rsp; mov eax, 5; pop rbp; ret"))
    plain = {o["id"] for o in machine.options(**image, address=0x401000)["options"]}
    entry = {o["id"]: o for o in machine.options(**image, address=0x401000, entry=True)["options"]}
    assert "return1" not in plain
    assert [r["text"] for r in entry["return1"]["listing"]][:2] == ["mov eax, 1", "ret"]
    # The six-byte change ends inside the next instruction, so that one is padded away.
    assert entry["return1"]["padding"] == 3 and len(entry["return1"]["replaces"]) == 3


def test_assembled_text_is_padded_to_an_instruction_boundary(tmp_path):
    image = code_image(tmp_path, assembled("mov eax, 5; add eax, 1; ret"), tail=b"\x90" * 8)
    short = machine.assemble(**image, address=0x401000, text="xor eax, eax")
    assert bytes.fromhex(short["bytes"]) == b"\x31\xc0\x90\x90\x90"
    long = machine.assemble(**image, address=0x401000, text="mov rax, 7 // seven")
    assert len(long["replaces"]) == 2 and long["listing"][0]["text"] == "mov rax, 7"
    for bad in ("frobnicate eax", "je loc_1520", "", " ; "):
        with pytest.raises(ValueError):
            machine.assemble(**image, address=0x401000, text=bad)
    with pytest.raises(ValueError, match="no bytes in the file"):
        machine.assemble(**image, address=0x500000, text="nop")
    with pytest.raises(ValueError, match="x86, x86-64 and AArch64"):
        machine.assemble(**{**image, "architecture": "MIPS"}, address=0x401000, text="nop")


def test_edited_listing_rejoins_the_old_code_after_a_straddling_change(tmp_path):
    code = assembled("mov eax, 5; add eax, 1; sub eax, 2; ret")
    image = code_image(tmp_path, code)
    rows = [(hex(i.address), i.bytes.hex(" ")) for i in machine.decoder("x64").disasm(code, 0x401000)]
    assert machine.edited_listing(**image, instructions=rows) == {"groups": []}
    # One byte turns the first instruction into a longer one that eats the second.
    image["runs"] = [["0x40", "48"]]
    group = machine.edited_listing(**image, instructions=rows)["groups"][0]
    assert group["replaces"][0] == "0x401000" and len(group["replaces"]) >= 2
    joined = b"".join(bytes.fromhex(r["bytes"]) for r in group["listing"])
    assert joined == (b"\x48" + code[1:])[: len(joined)]
    # A single replaced instruction stays a single row.
    image["runs"] = [["0x41", "09"]]
    group = machine.edited_listing(**image, instructions=rows)["groups"][0]
    assert group["replaces"] == ["0x401000"] and group["listing"][0]["text"] == "mov eax, 9"


def test_signature_opens_linker_bytes_and_is_unique(tmp_path):
    body = assembled("mov eax, 5; call 0x402000; lea rdi, [rip + 0x2000]; add eax, 0x1234; ret")
    decoy = bytearray(body)
    decoy[6] ^= 0x55  # The same code with another call target.
    image = code_image(tmp_path, body, tail=b"\x90" * 7 + bytes(decoy[:12]) + b"\xcc" * 9)
    result = pattern.create(**image, address=0x401000)
    assert result["matches"] == 1 and result["offsets"] == ["0x40"]
    text = {row["text"].split()[0]: row["mask"] for row in result["items"]}
    assert text["mov"] == "xxxxx" and text["call"] == "x????"
    assert text["lea"] == "xxx????"
    fixed = pattern.create(**image, address=0x401000, length=10)
    # A selection keeps its exact range. The open tail is dropped and both copies match.
    assert fixed["length"] == 6 and fixed["matches"] == 2
    query = " ".join(b if m == "x" else "??" for b, m in zip(re.findall("..", fixed["bytes"]), fixed["mask"]))
    found = search_bytes(image["path"], query)
    assert [r["offset"] for r in found["items"]] == ["0x40", hex(0x40 + len(body) + 7)]


def test_wildcard_search_pages_overlaps_and_rejects_nonsense(tmp_path):
    path = tmp_path / "data"
    path.write_bytes(b"\x10\x11\x12\x13\x21\x0a\x31\x00")
    assert [r["offset"] for r in search_bytes(path, "1? ??")["items"]] == ["0x0", "0x1", "0x2", "0x3"]
    assert [r["offset"] for r in search_bytes(path, "?1")["items"]] == ["0x1", "0x4", "0x6"]
    assert [r["offset"] for r in search_bytes(path, "21??31")["items"]] == ["0x4"]
    page = search_bytes(path, "1?", limit=2)
    assert page["next"] == "0x2"
    assert [r["offset"] for r in search_bytes(path, "1?", page["next"])["items"]] == ["0x2", "0x3"]
    for bad in ("??", "? ?", "1", "4g ??", "123 ??"):
        with pytest.raises(ValueError):
            search_bytes(path, bad)


@pytest.fixture
def service(tmp_path, monkeypatch):
    store = Store(tmp_path / "store")
    monkeypatch.setattr(runtime, "store", store)
    monkeypatch.setattr(runtime.pool, "store", store)
    with TestClient(app, headers=HEADERS) as client:
        yield client, store


def stored(store, path, project=None):
    project = project or store.create_project("Lab")["id"]
    binary = store.import_binary(project, path.name, path.read_bytes())
    store.update_binary(binary["id"], "ready", metadata=inspect_binary(path))
    return project, binary["id"]


def test_patch_endpoints_keep_the_original_and_export_a_copy(service, fixtures):
    client, store = service
    _project, binary = stored(store, fixtures["O0"])
    original = fixtures["O0"].read_bytes()
    url = f"/api/binaries/{binary}"
    assert client.get(url + "/patched").status_code == 422
    first = client.post(url + "/patches", json={"edits": [{"offset": "0x10", "bytes": "aabb"}]}).json()
    assert first["items"][0]["original"] == original[16:18].hex() and first["items"][0]["bytes"] == "aabb"
    assert first["previous"] == [{"offset": "0x10", "bytes": original[16:18].hex()}]
    copy = client.get(url + "/patched")
    assert copy.content == original[:16] + b"\xaa\xbb" + original[18:]
    assert "transform-O0.patched" in copy.headers["content-disposition"]
    assert store.path(binary).read_bytes() == original
    assert client.get(url + "/hex?offset=16&length=2").json()["bytes"] == original[16:18].hex()
    undone = client.post(url + "/patches", json={"edits": first["previous"]}).json()
    assert undone["items"] == [] and store.work(binary, "patches") is None
    for bad in (
        {"edits": [{"offset": hex(len(original)), "bytes": "00"}]},
        {"edits": [{"offset": "0x0", "bytes": "0"}]},
        {"edits": []},
    ):
        assert client.post(url + "/patches", json=bad).status_code == 422


def test_code_and_pattern_endpoints_use_real_machine_code(service, fixtures):
    client, store = service
    _project, binary = stored(store, fixtures["O0"])
    meta = store.binary(binary)["metadata"]
    main = next(f["address"] for f in meta["functions"] if f["name"] == "main")
    url = f"/api/binaries/{binary}"
    options = client.post(url + "/code", json={"address": main}).json()
    assert options["options"][0]["label"] == "Remove"
    typed = client.post(url + "/code", json={"address": main, "text": "mov eax, 3; ret"}).json()
    assert [r["text"] for r in typed["listing"]][:2] == ["mov eax, 3", "ret"]
    bad = client.post(url + "/code", json={"address": main, "text": "bogus"})
    assert bad.status_code == 422 and "assembler rejected" in bad.json()["detail"]
    signature = client.post(url + "/pattern", json={"address": main}).json()
    assert signature["matches"] == 1 and signature["code"]
    data = client.post(url + "/pattern", json={"address": meta["entrypoint"], "length": 4}).json()
    assert data["length"] <= 4


def test_colours_live_beside_notes_and_empty_notes_disappear(service, fixtures):
    client, store = service
    _project, binary = stored(store, fixtures["O0"])
    url = f"/api/binaries/{binary}/annotations"
    note = {"address": "0x1000", "name": None, "comment": "", "bookmark": False, "color": "amber"}
    client.put(url, json=note).raise_for_status()
    assert client.get(url).json() == [{"binary_id": binary, **note}]
    client.put(url, json={**note, "color": None, "comment": "why"}).raise_for_status()
    assert client.get(url).json()[0]["comment"] == "why" and client.get(url).json()[0]["color"] is None
    client.put(url, json={**note, "color": None}).raise_for_status()
    assert client.get(url).json() == []
    assert client.put(url, json={**note, "color": "teal"}).status_code == 422


def test_variable_names_survive_two_writers_and_reject_foreign_keys(service, fixtures):
    client, store = service
    _project, binary = stored(store, fixtures["O0"])
    url = f"/api/binaries/{binary}/names"
    one, two = json.dumps(["0x1000", "3", "v3"]), json.dumps(["0x1000", "4", "v4"])
    client.put(url, json={"key": one, "name": "count"}).raise_for_status()
    assert client.put(url, json={"key": two, "name": "limit"}).json() == {one: "count", two: "limit"}
    assert client.put(url, json={"key": one, "name": ""}).json() == {two: "limit"}
    for key, name in (("nope", "a"), ("[1,2]", "a"), (one, "1bad")):
        assert client.put(url, json={"key": key, "name": name}).status_code == 422


def test_portable_project_carries_patches_types_and_names(tmp_path, fixtures):
    store = Store(tmp_path / "one")
    project, binary = stored(store, fixtures["O0"])
    store.update_work(binary, "patches", lambda _: [["0x20", "ffee"]])
    types = {"declarations": "struct a { int b; };", "functions": {"0x1000": "int f(int)"}, "variables": {}}
    store.update_work(binary, "types", lambda _: types)
    key = json.dumps(["0x1000", "3", "v3"])
    store.update_work(binary, "names", lambda _: {key: "count"})
    exported = export_project(store, project)
    other = Store(tmp_path / "two")
    restored = import_project(other, PortableProject.model_validate(exported))["binaries"][0]["id"]
    assert other.work(restored, "patches") == [["0x20", "ffee"]]
    assert other.work(restored, "types") == types and other.work(restored, "names") == {key: "count"}
    old = {**exported, "format": "vera-portable-project-v2"}
    for name in ("patches", "types", "names"):
        old["binaries"] = [{k: v for k, v in b.items() if k != name} for b in old["binaries"]]
    import_project(other, PortableProject.model_validate(old))
    exported["binaries"][0]["patches"] = [{"offset": "0xffffffff", "bytes": "00"}]
    with pytest.raises(ValueError, match="cannot grow"):
        import_project(other, PortableProject.model_validate(exported))


def test_report_escapes_hostile_names_and_the_script_compiles(fixtures):
    data = fixtures["O0"].read_bytes()
    meta = inspect_binary(fixtures["O0"])
    hostile = "a|b\n`x`<img src=x>'''\"\"\""
    notes = [
        {"address": "0x1100", "name": "start_here", "comment": hostile, "bookmark": 1, "color": "red"},
        {"address": "0x1104", "name": None, "comment": "inside", "bookmark": 0, "color": None},
    ]
    summary = {
        "functions": [{"address": "0x1100", "name": "sub_1100", "size": 32, "external": False}],
        "imagebase": "0x0",
    }
    collected = report.collect(
        {"name": hostile, "sha256": "0" * 64, "size": len(data)},
        meta,
        summary,
        notes,
        [(16, b"\xaa\xbb")],
        {"declarations": "struct a { int b; };", "functions": {"0x1100": "int f(int)"}, "variables": {}},
        {json.dumps(["0x1100", "2", "v2"]): "count"},
        reader(data),
    )
    text = report.markdown(collected)
    row = next(line for line in text.splitlines() if "start_here" in line)
    assert row.count("|") - row.count("\\|") == 6 and "<img" not in text
    assert "`count`" in text and "`aa bb`" in text and "```c\nstruct a" in text
    script = report.ida_script(collected)
    compile(script, "notes.py", "exec")
    assert "colour" in script and "APPLY_PATCHES = False" in script


def test_capstone_and_keystone_agree_on_the_fixture_code(fixtures):
    """Assemble what Capstone prints for real code and expect the same meaning back."""
    meta = inspect_binary(fixtures["O2"])
    section = next(s for s in meta["sections"] if s["name"] == ".text")
    start, size = int(section["offset"], 16), section["file_size"]
    code = fixtures["O2"].read_bytes()[start : start + size]
    engine = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_64)
    checked = 0
    for item in engine.disasm(code, int(section["address"], 16)):
        text = f"{item.mnemonic} {item.op_str}".strip()
        if item.mnemonic in {"endbr64", "nop", "hlt"} or item.mnemonic.startswith("bnd"):
            continue
        again = machine.encode("x64", text, item.address)
        back = next(engine.disasm(again, item.address))
        # An absolute 64-bit load is the same instruction under its longer name.
        assert f"{back.mnemonic} {back.op_str}".strip().replace("movabs", "mov") == text
        checked += 1
    assert checked > 60


def test_missing_assembler_is_reported_and_ready_changes_stay(monkeypatch):
    monkeypatch.setitem(sys.modules, "keystone", None)
    with pytest.raises(ValueError, match="This build has no assembler"):
        machine.encode("x64", "nop", 0x1000)


def test_desktop_page_may_read_the_name_of_a_saved_copy(service):
    answer = service[0].get("/api/health", headers={"Origin": "tauri://localhost"})
    assert answer.headers["access-control-allow-origin"] == "tauri://localhost"
    assert "Content-Disposition" in answer.headers["access-control-expose-headers"]
