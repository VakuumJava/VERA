"""Listing details that must stay exact on real IDA output: positions and merges."""

import asyncio
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

import vera
from vera.config import ida_home
from vera.engines.pool import IdaSession

pytestmark = pytest.mark.skipif(ida_home() is None, reason="IDA Pro unavailable")

SCRIPT = """
import json, os, sys
from vera.engines.ida import startup
source, project, home = sys.argv[1:]
idapro = startup.load(home)
target, _ = startup.prepare_workspace(source, project)
os.chdir(project)
assert idapro.open_database(target, True) == 0
import ida_funcs, ida_hexrays, idautils
from vera.engines.ida.program import Program
from vera.engines.ida.tokens import syntax_points
Program()
compared, different, loops = 0, [], 0
for entry in idautils.Functions():
    if ida_funcs.get_func(entry).flags & (ida_funcs.FUNC_THUNK | ida_funcs.FUNC_LIB):
        continue
    cf = ida_hexrays.decompile(entry)
    if not cf:
        continue
    count = len(cf.get_pseudocode())
    actual = syntax_points(cf)
    expected = {}
    for item in cf.treeitems:
        loops += item.op == ida_hexrays.cit_do
        place = cf.find_item_coords(item)
        if place and place[0] is not None and 0 <= place[1] < count:
            if 0 < item.ea < 0xFFFFFFFFFFFFFFFF:
                expected.setdefault(place[1], []).append((place[0], not item.is_expr(), item.ea))
    for y in expected.keys() | actual.keys():
        left, right = sorted(expected.get(y, [])), sorted(actual.get(y, []))
        compared += len(left)
        if left != right:
            different.append([hex(entry), y])
print(json.dumps({"compared": compared, "different": different, "loops": loops}))
idapro.close_database(False)
"""


@pytest.mark.parametrize("build", ["O0", "O2"])
def test_positions_match_hex_rays(fixtures, tmp_path, build):
    result = subprocess.run(
        [sys.executable, "-c", SCRIPT, str(fixtures[build]), str(tmp_path), str(ida_home())],
        capture_output=True,
        text=True,
        timeout=100,
        env={**os.environ, "PYTHONPATH": str(Path(vera.__file__).parents[1])},
    )
    assert result.returncode == 0, result.stderr
    report = json.loads(result.stdout.splitlines()[-1])
    assert report["compared"] > 200
    assert report["different"] == []


@pytest.mark.parametrize("build", ["O0", "O2"])
def test_every_merge_feeds_a_real_operation(fixtures, tmp_path, build):
    async def read():
        session = IdaSession(fixtures[build], tmp_path)
        try:
            summary = await session.request()
            entries = [f for f in summary["functions"] if not f["external"]]
            return [await session.request("detail", address=f["address"]) for f in entries]
        finally:
            session.close()

    merges = 0
    for detail in asyncio.run(read()):
        operations = detail["operations"]
        producers = {o["output"]["id"]: o for o in operations if o["output"]}
        live, pending = (
            set(),
            [v["id"] for o in operations if o["opcode"] != "MULTIEQUAL" for v in o["inputs"]],
        )
        while pending:
            value = pending.pop()
            if value in live:
                continue
            live.add(value)
            pending += [v["id"] for v in producers.get(value, {"inputs": []})["inputs"]]
        for operation in operations:
            if operation["opcode"] == "MULTIEQUAL":
                merges += 1
                assert operation["output"]["id"] in live
    # Loops in the fixture keep their counters.
    assert merges > 0
