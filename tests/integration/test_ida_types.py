"""A project's own types on real IDA output, and the exported IDA script."""

import json
import subprocess
import sys
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import vera
from vera import runtime
from vera.app import app
from vera.config import ida_home
from vera.engines.pool import EnginePool
from vera.engines.ida.declarations import split_declarations
from vera.store.store import Store

HEADERS = {"Authorization": "Bearer test-session-token-not-for-production"}
needs_ida = pytest.mark.skipif(ida_home() is None, reason="IDA Pro unavailable")


def test_declarations_split_on_top_level_semicolons_only():
    text = "// int a;\nstruct a {\n  int b; /* } ; */\n  char c[4];\n};\n\ntypedef int d;;\nenum e { X = 1 };"
    parts = split_declarations(text)
    assert [line for line, _ in parts] == [2, 7, 8]
    assert parts[0][1].startswith("struct a {") and "*/" not in parts[0][1]
    with pytest.raises(ValueError, match="Line 3"):
        split_declarations("int a;\n\nstruct b { int c; }")
    assert split_declarations(" // nothing\n") == []


@pytest.fixture(scope="module")
def analyzed(tmp_path_factory, fixtures):
    store = Store(tmp_path_factory.mktemp("types"))
    saved = runtime.store, runtime.pool
    runtime.store, runtime.pool = store, EnginePool(store)
    try:
        with TestClient(app, headers=HEADERS) as client:
            project = client.post("/api/projects", json={"name": "Types"}).json()["id"]
            urls = []
            for _ in range(2):
                sent = client.post(
                    f"/api/projects/{project}/binaries",
                    files={"file": ("transform", fixtures["O0"].read_bytes())},
                )
                urls.append("/api/binaries/" + sent.json()["binary"]["id"])
            end = time.monotonic() + 100
            while any(client.get(u).json()["status"] != "ready" for u in urls):
                assert time.monotonic() < end, client.get(urls[0]).text[:500]
                time.sleep(0.2)
            rows = client.get(urls[0] + "/functions").json()
            yield client, urls, {f["name"]: f["address"] for f in rows}
    finally:
        runtime.store, runtime.pool = saved


@needs_ida
def test_types_change_one_project_and_leave_the_shared_database_alone(analyzed):
    client, (url, twin), names = analyzed
    buffer, writer = names["transform_buffer"], names["write_result"]
    before = {a: client.get(f"{url}/functions/{a}").json() for a in (buffer, writer)}
    types = {
        "declarations": "struct buf_t {\n  unsigned char *data;\n  unsigned long size;\n};",
        "functions": {buffer: "void __cdecl(buf_t *out, const uint8_t *in, unsigned int n)"},
        "variables": {buffer: {"i": {"type": "int"}}},
    }
    saved = client.put(url + "/types", json=types)
    assert saved.status_code == 200, saved.text
    where = saved.json()["types"]["variables"][buffer]["i"]["where"]
    assert where and saved.json()["notes"] == []
    typed = client.get(f"{url}/functions/{buffer}").json()
    assert typed["typed"] and "buf_t *out" in typed["pseudocode"] and "out->data" in typed["pseudocode"]
    assert "  int i;" in typed["pseudocode"] and typed["parameters"][0]["type"] == "buf_t *"
    # A caller sees the new prototype of its callee.
    assert "(buf_t *)output" in client.get(f"{url}/functions/{writer}").json()["pseudocode"]
    listed = {f["address"]: f for f in client.get(url + "/functions").json()}
    assert "buf_t" in listed[buffer]["signature"]
    # The same file in another entry keeps the original listing.
    for address, original in before.items():
        assert client.get(f"{twin}/functions/{address}").json()["pseudocode"] == original["pseudocode"]
    client.put(url + "/types", json={}).raise_for_status()
    for address, original in before.items():
        assert client.get(f"{url}/functions/{address}").json() == original


@needs_ida
def test_rejected_types_change_nothing_and_name_the_problem(analyzed):
    client, (url, _twin), names = analyzed
    buffer = names["transform_buffer"]
    good = {"functions": {buffer: "void f(char *out, char *in, int n)"}}
    client.put(url + "/types", json=good).raise_for_status()
    for bad, message in (
        ({"declarations": "struct a { int b; };\nstruct c { nosuch x; };"}, "Line 2"),
        ({"declarations": "typedef unsigned short uint8_t;"}, "already has its own type uint8_t"),
        ({"functions": {buffer: "int"}}, "enter a function type"),
        ({"functions": {buffer: "missing_t f(int)"}}, "does not know this type"),
        ({"variables": {buffer: {"nothere": {"type": "int"}}}}, "not a variable"),
        ({"variables": {buffer: {"out": {"type": "int"}}}}, "is a parameter"),
    ):
        answer = client.put(url + "/types", json=bad)
        assert answer.status_code == 422 and message in answer.json()["detail"], answer.text
    kept = client.get(url + "/types").json()
    assert kept["functions"] == good["functions"] and not kept["declarations"]
    # A variable that no longer exists is reported, never applied to another one.
    stale = {**good, "variables": {buffer: {"i": {"type": "short", "where": "1:s2"}}}}
    answer = client.put(url + "/types", json=stale).json()
    assert "was not applied" in answer["notes"][0]
    listing = client.get(f"{url}/functions/{buffer}").json()
    assert any("was not applied" in w for w in listing["warnings"])
    # A pointer to an unknown structure is legal C, so a typo gets a note.
    guess = {"functions": {buffer: "void f(struct packte *out, struct packet *in, int n)"}}
    guess["declarations"] = "struct packet { int size; };"
    notes = client.put(url + "/types", json=guess).json()["notes"]
    assert len(notes) == 1 and notes[0].startswith("packte has no declaration")
    client.put(url + "/types", json={}).raise_for_status()


CHECK = """
import json, os, sys
from vera.engines.ida import startup
source, project, home, script, expected = sys.argv[1:]
idapro = startup.load(home)
os.chdir(project)
target, _ = startup.prepare_workspace(source, project)
assert idapro.open_database(target, True) == 0
exec(compile(open(script).read(), script, "exec"), {"__name__": "__main__"})
import ida_bytes, ida_hexrays, ida_name, idc
want = json.loads(expected)
ea = int(want["address"], 16)
print("RESULT " + json.dumps({
    "name": ida_name.get_name(ea),
    "comment": idc.get_func_cmt(ea, 1),
    "inside": idc.get_cmt(int(want["inside"], 16), 1),
    "color": idc.get_color(ea, idc.CIC_FUNC),
    "code": str(ida_hexrays.decompile(ea)),
    "byte": ida_bytes.get_byte(ea),
}))
idapro.close_database(False)
"""


@needs_ida
def test_exported_script_brings_the_notes_into_ida(analyzed, fixtures, tmp_path):
    client, (url, _twin), names = analyzed
    buffer = names["transform_buffer"]
    detail = client.get(f"{url}/functions/{buffer}").json()
    inside = detail["instructions"][3]["address"]
    note = {"address": buffer, "name": "encode", "comment": 'line "one"\nline two', "bookmark": True}
    client.put(url + "/annotations", json={**note, "color": "green"}).raise_for_status()
    client.put(
        url + "/annotations", json={"address": inside, "comment": "here", "bookmark": False}
    ).raise_for_status()
    token = next(t for t in detail["line_map"] if t["kind"] == "variable" and t["text"] == "i")
    key = json.dumps([buffer, token["symbol_id"], "i"])
    client.put(url + "/names", json={"key": key, "name": "position"}).raise_for_status()
    types = {
        "declarations": "struct buf_t { unsigned char *data; };",
        "functions": {buffer: "void __cdecl(buf_t *out, const uint8_t *in, unsigned int n)"},
        "variables": {buffer: {"i": {"type": "int"}}},
    }
    client.put(url + "/types", json=types).raise_for_status()
    text = client.get(url + "/report?format=markdown").text
    for part in ("encode", "position", "struct buf_t", "here", "green"):
        assert part in text
    script = tmp_path / "notes.py"
    script.write_text(client.get(url + "/report?format=ida").text)
    work = tmp_path / "ida"
    work.mkdir()
    run = subprocess.run(
        [
            sys.executable,
            "-c",
            CHECK,
            str(fixtures["O0"]),
            str(work),
            str(ida_home()),
            str(script),
            json.dumps({"address": buffer, "inside": inside}),
        ],
        capture_output=True,
        text=True,
        timeout=100,
        env={"PYTHONPATH": str(Path(vera.__file__).parents[1]), "PATH": "/usr/bin", "HOME": str(Path.home())},
    )
    line = next((x for x in run.stdout.splitlines() if x.startswith("RESULT ")), None)
    assert line, run.stdout[-1500:] + run.stderr[-1500:]
    result = json.loads(line[7:])
    assert result["name"] == "encode" and result["comment"] == note["comment"] and result["inside"] == "here"
    assert result["color"] == 0x6FB55A
    assert "int position;" in result["code"] and "buf_t *out" in result["code"]
