"""Closed byte permutations. No imported executable is run in these tests."""

import hashlib
import random
import subprocess
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from vera.app import app
from vera.runtime import store
from vera.analysis.binary import inspect_binary
from vera.reit.inverse import analyze
from vera.reit.origin import _mapped_range, _raw_location, from_artifact

# A mix of decimal and hexadecimal indexes that Hex-Rays may emit in a
# multi-line layout. This example uses our own data.
CONDITION = """((((((input[0] == data[0x11]) && (input[1] == data[1])) && (input[2] == data[2])) &&
        ((input[3] == data[3] && (input[4] == data[4])))) &&
       ((input[5] == data[0xf] && ((input[6] == data[8] && (input[7] == data[7])))))) &&
      (input[8] == data[0xe])) &&
     (((((input[9] == data[6] && (input[10] == data[0xb])) && (input[0xb] == data[10])) &&
       (((input[0xc] == data[0xc] && (input[0xd] == data[0xd])) &&
        ((input[0xe] == data[9] && ((input[0xf] == data[5] && (input[0x10] == data[0x10])))))))) &&
      (input[0x11] == data[0])))"""
ORDER = [17, 1, 2, 3, 4, 15, 8, 7, 14, 6, 11, 10, 12, 13, 9, 5, 16, 0]
FULL = (
    r"""int main(void)
{
  char input[18];
  FILE *stream = fopen("example.txt", "r");
  if (stream == NULL) return 1;
  for (int i = 0; i < 0x12; i++) {
    if (fscanf(stream,"%c",input + i) != 1) return 1;
  }
  /* ignored false match: if (ignored[0] == text[0]) */
  puts("if (not_real[1] == chars[0])");
  if ("""
    + CONDITION
    + r""") {
    external_result();
    return 0;
  }
  return 1;
}
"""
)


def test_nested_array_checks_in_whole_c_function_and_selection():
    source = bytes(range(18))
    for fragment in [FULL, CONDITION, "if (" + CONDITION + ") {", "return " + CONDITION + ";"]:
        r = analyze(fragment, start_line=25, target=source.hex())
        assert r["verified"] and r["input_name"] == "input" and r["output_name"] == "data"
        assert r["permutation"]["order"] == ORDER
        assert bytes.fromhex(r["value"]) == bytes(ORDER)
        assert r["trace"][0]["after"] == "11"
        for i, step in enumerate(r["trace"]):
            line = fragment.splitlines()[step["line"] - 25]
            assert line[step["column"] - 1 : step["end_column"] - 1].startswith("input[")
            assert step["address"] is None and int(step["after"], 16) == ORDER[i]
        assert r["trace"][0]["column"] != r["trace"][1]["column"]
        for forbidden in ("external_result", "fopen", "example.txt", "puts", "fscanf", source.hex()):
            assert forbidden not in r["code"]


def test_symbolic_plan_known_bytes_and_generated_python(tmp_path):
    check = "if ((a[2] == b[0]) && b[1] == a[0] && (a[1]) == (b[2]))"
    plan = analyze(check)
    assert plan["value"] is plan["target"] is None
    assert not plan["verified"] and not plan["requires_key"]
    assert all(s["after"] is None for s in plan["trace"])
    r = analyze(check, mode="bytes", target="41 00 ff")
    assert r["value"] == "00ff41"
    assert analyze(check, target=r["value"], swap_arrays=True)["value"] == "4100ff"
    assert r["code"] == plan["code"]
    output = tmp_path / "map.py"
    output.write_text(plan["code"])

    # Run only the generated closed template with our three test bytes.
    def run(text):
        return subprocess.run(
            [sys.executable, "-I", str(output)], input=text, capture_output=True, text=True, timeout=5
        )

    assert run("41 00\nff").stdout.strip() == "00ff41"
    assert run("41").returncode and "Expected 3 bytes" in run("41").stderr
    with pytest.raises(ValueError, match="Expected 3 bytes"):
        analyze(check, target="ffff")


def test_saved_18_byte_map_explains_missing_input_without_inventing_output(tmp_path):
    script = tmp_path / "inverse.py"
    script.write_text(analyze(CONDITION)["code"], encoding="utf-8")

    def run(text):
        return subprocess.run(
            [sys.executable, "-I", str(script)], input=text, capture_output=True, text=True, timeout=5
        )

    for text in ("", "  \t\n", "0 0", "wrong"):
        failed = run(text)
        assert failed.returncode != 0 and not failed.stdout
        assert "18" in failed.stderr and "36 hex digits" in failed.stderr
        assert "stdin" in failed.stderr and "got 0" not in failed.stderr
    valid = run(bytes(range(18)).hex(" "))
    assert valid.returncode == 0 and not valid.stderr
    assert valid.stdout.strip() == bytes(ORDER).hex()


@pytest.mark.parametrize("size", [1, 2, 3, 6, 18, 63, 128, 256])
def test_permutation_reorders_by_index_not_character_or_text_position(size):
    rng = random.Random(size)
    order = list(range(size))
    rng.shuffle(order)
    values = bytes(rng.randrange(8) for _ in order)
    pairs = [f"a[{i}] == b[{hex(j)}]" if not i % 2 else f"b[{j}]==a[{i}]" for i, j in enumerate(order)]
    rest = pairs[1:]
    rng.shuffle(rest)
    src = " && ".join([pairs[0], *rest])
    r = analyze(src, target=values.hex())
    assert r["permutation"]["order"] == order
    assert bytes.fromhex(r["value"]) == bytes(values[j] for j in order)
    if size > 1:
        assert analyze(src, swap_arrays=True, target=r["value"])["value"] == values.hex()


@pytest.mark.parametrize(
    "source",
    [
        "if (a[0] == b[1] || a[1] == b[0])",
        "if (!(a[0] == b[0]))",
        "if (allow && a[0] == b[0])",
        "if (a[0] == b[0] && allow())",
        "a[0] == b[0] && a[0] == b[1]",
        "a[0] == b[0] && a[1] == b[0]",
        "a[0] == b[1] && a[2] == b[0]",
        "a[0] == b[1] && a[1] == b[2]",
        "a[0] == b[0] && a[1] == c[1]",
        "a[i] == b[0] && a[1] == b[1]",
        "a[0] == b[0] && a[1] == b[256]",
        "a[0] == b[-1]",
        "a[0] == a[0]",
        "if (a[0]==b[0]) {} if (c[0]==d[0]) {}",
        'puts("a[0]==b[0]");',
        "if (a[0] == b[0]) + 1 && a[1]==b[1]",
        "a[0]==b[0] && a[1]==b[(int)foo()]",
        "#if 0\nif (a[0]==b[0]) return 1;\n#endif",
        "if (a[0]==b[0]",
        "if (a[0]==b[0]) {} /*",
        "if (a[0]==b[0] && a[1]!=b[1])",
        "if (a[0]==b[0] && a[1]==b[1] || a[2]==b[2])",
        "(a[0]==b[0]) && (b[1]==a[1]) && (c[2]==a[2])",
        "if (a[0]==b[0] && (unsigned)a[1]==b[1])",
        "a[0] == b[0]" + " " * 8192,
    ],
)
def test_no_partial_or_ambiguous_permutation(source):
    with pytest.raises(ValueError):
        analyze(source)


@pytest.mark.parametrize("newline", ["\n", "\r\n"])
def test_positions_across_comments_tabs_utf16_and_split_expression(newline):
    source = "if (/* 🦉 */\ta[0] /*note*/ == \n  b[\n0x0U]) {}".replace("\n", newline)
    result = analyze(source, start_line=11)
    row = result["trace"][0]
    assert row["line"] == 11
    assert row["column"] == len(source.split("a[0]")[0].encode("utf-16-le")) // 2 + 1
    assert row["source_line"] == 12 and row["source_column"] == 3
    assert row["end_line"] == 13 and row["end_column"] == 6


def test_original_raw_binding_checks_source_operands_and_address():
    src = "x[0]==y[1]&&x[1]==y[0]"
    plan = analyze(src, start_line=2)
    detail = {"pseudocode": "void main(){\n  if (" + src + ") {}", "line_map": [], "operations": []}
    for i, step in enumerate(plan["trace"]):
        detail["operations"].append(
            {
                "id": str(i),
                "opcode": "INT_EQUAL",
                "address": hex(256 + i),
                "inputs": [
                    {"id": "a", "size": 1, "space": "stack"},
                    {"id": "b", "size": 1, "space": "ram", "text": f"(ram, {hex(4097 - i)}, 1)"},
                ],
            }
        )
        for name, col, value in [("x", step["input_column"], "a"), ("y", step["source_column"], "b")]:
            detail["line_map"].append(
                {
                    "line": 2,
                    "column": col + 6,
                    "kind": "variable",
                    "text": name,
                    "value_id": value,
                    "operation_id": str(i),
                }
            )
    assert _raw_location(detail, src, 2, 7, plan) == 4096
    assert [r["address"] for r in plan["trace"]] == ["0x100", "0x101"]
    with pytest.raises(ValueError, match="differs"):
        _raw_location(detail, src + " ", 2, 7, plan)
    detail["operations"][1]["inputs"][1]["text"] = "(ram, 0x8000, 1)"
    with pytest.raises(ValueError, match="base address"):
        _raw_location(detail, src, 2, 7, plan)
    detail["operations"][1]["inputs"][1]["size"] = 4
    with pytest.raises(ValueError, match="byte"):
        _raw_location(detail, src, 2, 7, plan)


def test_file_mapping_cannot_span_sections():
    section = {"mapped": True, "name": "section", "offset": "0x20", "rva": "0x1000", "file_size": 8}
    meta = {"sections": [section], "imagebase": "0x0", "base": "0x100000"}
    assert _mapped_range(meta, 0x101006, 2) == ("section", 0x26)
    for start, length in [(0x101007, 2), (0x101008, 1), (0x101000, 9)]:
        with pytest.raises(ValueError):
            _mapped_range(meta, start, length)


def test_changed_artifact_is_rejected_before_lookup(tmp_path):
    artifact = tmp_path / "sample.dat"
    artifact.write_bytes(b"modified")
    meta = {"path": str(artifact), "sha256": hashlib.sha256(b"original").hexdigest()}
    src = "x[0] == y[0]"
    plan = analyze(src)
    with pytest.raises(ValueError, match="File changed since import"):
        from_artifact(plan, meta, src, 1)
    assert plan["value"] is None and not plan["verified"]
    assert plan["permutation"] == {"order": [0]}


def test_uninitialized_elf_object_never_becomes_known_zeroes(tmp_path):
    exe = tmp_path / "empty"
    subprocess.run(
        ["gcc", "-x", "c", "-o", str(exe), "-"],
        input=b"unsigned char palette[2]; int main(void) {return 0;}",
        check=True,
    )
    exe.chmod(0o600)
    meta = {
        "path": str(exe),
        "sha256": hashlib.sha256(exe.read_bytes()).hexdigest(),
        "detail": None,
    }
    src = "x[0] == palette[1] && x[1] == palette[0]"
    plan = analyze(src)
    with pytest.raises(ValueError, match="file-backed ELF object named palette"):
        from_artifact(plan, meta, src, 1)
    assert not plan["verified"] and plan["target"] is None


def test_lookup_elf_from_existing_project_and_manual_override(tmp_path):
    exe = tmp_path / "colors"
    source = Path(__file__).parent / "fixtures/byte_map.c"
    subprocess.run(["gcc", "-O0", "-fPIE", "-pie", str(source), "-o", str(exe)], check=True)
    exe.chmod(0o600)
    blob = exe.read_bytes()
    project = store.create_project("Array mapping")
    item = store.import_binary(project["id"], exe.name, blob)
    store.update_binary(item["id"], "ready", inspect_binary(str(exe)))
    store.cache(item["sha256"], "functions", {"imagebase": "0x100000", "functions": []})
    request = {"source": source.read_text(), "origin": {"binary_id": item["id"]}}
    with TestClient(app, headers={"Authorization": "Bearer test-session-token-not-for-production"}) as client:
        response = client.post("/api/reit", json=request)
        assert response.status_code == 200
        r = response.json()
        assert r["verified"] and bytes.fromhex(r["value"]) == b"VERA!!"
        origin = r["permutation"]["origin"]
        assert origin["kind"] == "symbol" and origin["binary"] == "colors"
        assert int(origin["address"], 16) > 0x100000
        offset = int(origin["offset"], 16)
        assert blob[offset : offset + 6] == bytes.fromhex(r["target"])
        assert hashlib.sha256(blob).hexdigest() == item["sha256"]
        assert response.headers["cache-control"] == "no-store"
        for bad in ["a[0]==palette[0]", "a[0]==unknown[0]"]:
            fallback = client.post("/api/reit", json={**request, "source": bad}).json()
            assert fallback["permutation"]["lookup_error"]
            assert not fallback["verified"] and fallback["value"] is None
        manual = client.post("/api/reit", json={**request, "target": "000000000000"}).json()
        assert manual["value"] == "000000000000" and not manual["permutation"].get("origin")
        assert client.post("/api/reit", json={**request, "origin": {"path": str(exe)}}).status_code == 422
