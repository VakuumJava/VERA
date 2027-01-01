"""Arithmetic tests use only in-tree input and the generated arithmetic routines."""

import shutil
import subprocess
import sys

import pytest
from fastapi.testclient import TestClient

from vera.app import app
from vera.analysis.assembly import translate
from vera.analysis.scalar_solver import solve_value
from vera.analysis.value_flow import ValueGraph, parse_integer


def calculate(source, **request):
    program = translate(source)
    return solve_value(
        program["operations"], program["parameters"], {"value_id": program["output"]["id"], **request}
    )


@pytest.mark.parametrize(
    "text,width,n",
    [
        ("-1", 8, 255),
        ("+42", 16, 42),
        ("0XFE", 8, 254),
        ("-128", 8, 128),
        ("0b1011", 32, 11),
        ("0xffffffffffffffff", 64, 2**64 - 1),
        ("012", 8, 12),
    ],
)
def test_integer_formats(text, width, n):
    assert parse_integer(text, width) == n


@pytest.mark.parametrize("text", ["256", "-129", "1.2", "0x", "12+1", "", "(1)", "0b2", "1_2"])
def test_reject_integer(text):
    with pytest.raises(ValueError):
        parse_integer(text, 8)


@pytest.mark.parametrize(
    "source,expected",
    [
        ("mov al,0xff\ninc al\nret", 0),
        ("mov eax, 0xffffffff\nsar eax, 31", 0xFFFFFFFF),
        ("mov ax,0xffff\nimul ax,ax,0xffff", 1),
        ("mov al, 0x81\nror al, 1\nret", 0xC0),
        ("mov al, 0x81\nrol al, 1\nret", 3),
        ("mov eax, 0xff00\nnot eax\nneg eax", 0xFF01),
        ("0x00000001 <+1>: mov eax,0x5\n=> 0x2 <+2>: add eax,0x6", 11),
        ("01: 31 f2  mov eax,01eh\nsub eax,3", 27),
        ("mov w0, #-1\nlsr w0,w0,#30\nret", 3),
        ("calc:\nsub w0,wzr,#7\nasr w0,w0,#1", 0xFFFFFFFC),
        ("mov x1, #0xFFFFFFFFFFFFFFFF\nadd x0,x1,#12 // hi\nret", 11),
        ("mov rax, 0x8000000000000000\nshr rax,0x3f", 1),
        ("mov w1, #0x53\neor w0,w1,#0x41\nadd w0,w0,#17", 35),
        ("movl $0x41, %eax # seed\nxorl $0x53,%eax\naddl $17,%eax\nretq", 35),
        ("xor eax,eax\nadd eax,35\nret", 35),
        ("0: 31 c0 xor %eax,%eax\n2: 83 c0 11 add $0x11,%eax\nret", 17),
        ("movabsq $-1,%rax\nshrq $63,%rax", 1),
        ("eor x0,x1,x1\nadd x0,x0,#11", 11),
        ("sub al,al\nret", 0),
    ],
)
def test_fixed_width_arithmetic(source, expected):
    detail = translate(source)
    result = calculate(source)
    assert detail["values"][detail["output"]["id"]]["value"] == hex(expected)
    assert result["status"] == "evaluated"
    assert result["solutions"][0]["value"] == hex(expected)
    assert result["solutions"][0]["trace"][-1]["value"] == hex(expected)


@pytest.mark.parametrize(
    "bad",
    [
        "call foo",
        "mov eax, [ebx]",
        "sub w0, w1, x2",
        "mov eax, 1\ncmp eax, 1",
        "mov eax, 1\nret\nadd eax, 1",
        "mov eax, 1\njmp start",
        "mov edx, 1\nret",
        "foo:\n",
        "xor ax, 1\nmov al, 3",
        "inc eax,1",
        "add w0, w0",
        "mvn wzr,w2",
        "mov rax, 1\nshl rax, 64",
        "mov eax, 0x100000000",
        "mov eax, '1'",
        "nop",
        "mov eax, 0\nmov eax, whatever()",
        "movl $1,%ax",
        "movl 42,%eax",
        "mov 4(%rdi),%eax",
        "xorq %eax,%eax",
        "mov %edi, eax",
        "movzx eax, edi",
        "movsx rax, 0xff",
        "movsx eax, dil\nadd eax, edi",
        "mov eax, 1\nmovzx eax, al",
        "movsbl %di,%eax",
        "sxtw w0,w1",
        "sxtw x0,w1\nadd x0,x0,x1",
        "mov eax, 1\n" * 129,
    ],
)
def test_assembly_never_silently_drops_unknown_semantics(bad):
    with pytest.raises(ValueError):
        translate(bad)


def test_solver_models_are_replayed_and_bounded():
    one = calculate("mov eax,edi\nxor eax,0x53\nadd eax,17\nret", target="35")
    assert one["complete"] and one["status"] == "sat"
    assert one["solutions"][0]["inputs"] == {"input:edi": "0x41"}
    assert [x["value"] for x in one["solutions"][0]["trace"]] == ["0x41", "0x12", "0x23"]
    many = calculate("and al, 15", target="7")
    assert not many["complete"]
    inputs = [int(s["inputs"]["input:al"], 16) for s in many["solutions"]]
    assert len(set(inputs)) == 8 and all(v & 15 == 7 for v in inputs)
    none = calculate("and al, 15", target="16")
    assert none["complete"] and not none["solutions"] and none["status"] == "unsat"
    multi = calculate("add w0, w1, w2", inputs={"input:w1": "32"}, target="47")
    assert multi["solutions"][0]["inputs"] == {"input:w1": "0x20", "input:w2": "0xf"}
    with pytest.raises(ValueError, match="every argument"):
        calculate("add w0, w1, w2", inputs={"input:w2": "5"})
    with pytest.raises(ValueError, match="do not belong"):
        calculate("add w0,w0,#1", inputs={"input:w9": "5"})


@pytest.mark.parametrize(
    "text,reg,bits,expected",
    [
        ("movzx eax,dil\nadd eax,1\nret", "dil", 8, 256),
        ("movsx eax,dil\nadd eax,1\nret", "dil", 8, 0),
        ("movsxd rax,edi\nret", "edi", 32, 2**64 - 1),
        ("movzbl %dil,%eax\nretq", "dil", 8, 255),
        ("movswq %di,%rax\nretq", "di", 16, 2**64 - 1),
        ("movslq %r8d,%rax\nretq", "r8d", 32, 2**64 - 1),
        ("sxtw x0, w1\nret", "w1", 32, 2**64 - 1),
        ("uxtw x0, w1\nret", "w1", 32, 2**32 - 1),
    ],
)
def test_extension_inputs(text, reg, bits, expected, tmp_path):
    program = translate(text)
    assert program["parameters"][0]["size"] == bits // 8
    assert f"compute(uint{bits}_t {reg})" in program["code"]
    assert calculate(text, inputs={"input:" + reg: "-1"})["solutions"][0]["value"] == hex(expected)
    result = calculate(text, target=hex(expected))
    assert result["complete"]
    assert result["solutions"][0]["inputs"] == {"input:" + reg: hex(2**bits - 1)}
    if cc := shutil.which("cc"):
        source = tmp_path / "check.c"
        source.write_text(
            program["code"] + f"int main(void) {{ return compute(UINT{bits}_MAX) != {expected}ULL; }}"
        )
        output = tmp_path / "check"
        subprocess.run(
            [cc, "-std=c99", "-O2", "-Wall", "-Werror", str(source), "-o", str(output)], check=True
        )
        subprocess.run([str(output)], check=True, timeout=5)


def test_real_generated_python_and_c(tmp_path):
    source = "mov ax,di\nimul ax,ax,0xffff\nrol ax,3\nadd ax,17\nret"
    result = calculate(source, target="0x19")
    py = tmp_path / "solve.py"
    py.write_text(result["code"])
    executed = subprocess.check_output([sys.executable, str(py)], text=True)
    assert "'arg0': '0xffff'" in executed and "-> 0x19" in executed
    if shutil.which("gcc"):
        c = tmp_path / "compute.c"
        c.write_text(translate(source)["code"] + "int main(void) { return compute(65535) != 25; }")
        subprocess.run(
            ["gcc", "-O2", "-Wall", "-Werror", "-o", str(tmp_path / "compute"), str(c)], check=True
        )
        subprocess.run([str(tmp_path / "compute")], check=True)


def test_facts_and_no_untrusted_source_in_solver():
    parsed = translate("mov eax, edi\nadd eax, 1")
    inp = parsed["operations"][0]["inputs"][0]
    inp["text"] = parsed["parameters"][0]["name"] = "unsafe\nraise Exception('no')"
    response = solve_value(
        parsed["operations"], parsed["parameters"], {"value_id": "line:2", "target": "2"}, include_c=True
    )
    assert "raise Exception" not in response["code"]
    assert "raise Exception" not in response["c_code"]
    assert response["solutions"][0]["inputs"] == {"input:edi": "0x1"}
    for opcode, status in [
        ("LOAD", "memory"),
        ("MULTIEQUAL", "merge"),
        ("CALL", "call"),
        ("UNKNOWN", "unknown"),
    ]:
        parsed["operations"][0]["opcode"] = opcode
        graph = ValueGraph(parsed["operations"], parsed["parameters"])
        assert graph.fact("line:1")["status"] == status
        assert graph.fact("line:2")["status"] == "dependent"
        with pytest.raises(ValueError):
            graph.plan("line:2")


def test_assembly_worker_api():
    with TestClient(app) as client:
        payload = {"source": "mov w0,#41\nadd w0,w0,#1"}
        assert client.post("/api/assembly", json=payload).status_code == 401
        client.headers.update({"Authorization": "Bearer test-session-token-not-for-production"})
        r = client.post("/api/assembly", json=payload)
        assert r.status_code == 200 and "uint32_t compute(void)" in r.json()["code"]
        assert client.post("/api/assembly", json={**payload, "source": "mov eax,[ebx]"}).status_code == 422
        assert (
            client.post("/api/assembly", json={**payload, "calculation": {"value_id": "line:9"}}).status_code
            == 422
        )
        result = client.post("/api/assembly", json={**payload, "calculation": {"value_id": "line:2"}})
        assert result.json()["calculation"]["solutions"][0]["value"] == "0x2a"
        preview = client.post("/api/assembly", json={**payload, "preview": "constant"})
        assert preview.json()["calculation"]["solutions"][0]["value"] == "0x2a"
        custom = {"source": "mov al,dil\nxor al,0x53"}
        assert (
            "calculation" not in client.post("/api/assembly", json={**custom, "preview": "constant"}).json()
        )
        example = client.post("/api/assembly", json={**custom, "preview": "example"}).json()
        sample = example["calculation"]["solutions"][0]
        assert sample["inputs"] == {"input:dil": "0x41"} and sample["value"] == "0x12"


@pytest.mark.parametrize(
    "source",
    [
        "lea eax,[rdi+rdi*4-0x11]",
        "lea eax, [EDI * 0x4 + EDI + -0x11]",
        "leal -17(%rdi,%rdi,4),%eax",
    ],
)
def test_lea_scaled_integer_math_and_generated_source(source, tmp_path):
    detail = translate(source)
    assert "edi + edi * 4U - 0x11U" in detail["code"]
    assert detail["values"]["line:1"]["inputs"] == ["input:edi"]
    assert calculate(source, inputs={"input:edi": "0xffffffff"})["solutions"][0]["value"] == "0xffffffea"
    result = calculate(source, target="8")
    assert result["complete"] and result["solutions"][0]["inputs"] == {"input:edi": "0x5"}
    generated = tmp_path / "solve.py"
    generated.write_text(result["code"])
    assert "'arg0': '0x5'" in subprocess.check_output([sys.executable, str(generated)], text=True, timeout=10)
    if cc := shutil.which("cc"):
        c = tmp_path / "calculation.c"
        c.write_text(
            detail["code"] + "int main(void){return compute(5)!=8 || compute(0xffffffffU)!=0xffffffeaU;}"
        )
        output = tmp_path / "check"
        subprocess.run([cc, "-std=c99", "-Wall", "-Werror", str(c), "-o", str(output)], check=True)
        subprocess.run([str(output)], check=True, timeout=5)


@pytest.mark.parametrize(
    "source,inputs,expected",
    [
        ("lea eax, [rdi + 0x11]", {"input:edi": "0x12"}, "0x23"),
        ("lea rax, [r8 + r9*8]", {"input:r8": "0x1", "input:r9": "0x2000000000000000"}, "0x1"),
        ("lea eax, [r9*2+7]", {"input:r9d": "1"}, "0x9"),
        ("leaq 1(,%r9,2),%rax", {"input:r9": "8"}, "0x11"),
        ("mov eax, 4\nlea eax, [rax+rax*2]", {}, "0xc"),
        ("leal (%edi,%esi),%eax", {"input:edi": "5", "input:esi": "4"}, "0x9"),
    ],
)
def test_lea_operand_shapes(source, inputs, expected):
    assert calculate(source, inputs=inputs)["solutions"][0]["value"] == expected


@pytest.mark.parametrize(
    "source",
    [
        "lea eax,[rip + foo]",
        "lea eax,[rsi+edi]",
        "lea rax,[eax]",
        "leal (,%rax,3),%eax",
        "lea al,[rax+4]",
        "leaq (%rdi),%eax",
        "lea eax,[rdi*16+4]",
        "lea eax,[foo*2]",
        "lea eax,[rdi+rax+rcx]",
        "lea eax,[[rdi]]",
        "lea eax,[rax+4+7]",
        "lea eax,[rsp+]",
        "lea eax,[rdi*4*2]",
        "leal (%rdi,,4),%eax",
        "leal (rdi),%eax",
        "lea eax,[rdi--4]",
    ],
)
def test_lea_rejects_unsupported_semantics(source):
    with pytest.raises(ValueError, match="Line 1"):
        translate(source)


def test_arithmetic_trace_keeps_input_offsets_without_inventing_addresses():
    source = "0000000000001250 <transform_byte>:\n1250: f3 0f 1e fa endbr64\n1254: 83 f7 53 xor edi,0x53\n1257: 8d 47 11 lea eax,[rdi+0x11]\n125a: c3 ret"
    parsed = translate(source)
    assert parsed["warnings"] and "endbr64" in parsed["warnings"][0]
    assert [(line["line"], line["address"]) for line in parsed["listing"]] == [(3, "0x1254"), (4, "0x1257")]
    result = calculate(source, target="0x23")
    assert result["solutions"][0]["inputs"] == {"input:edi": "0x41"}
    assert [s["address"] for s in result["solutions"][0]["trace"]] == ["0x1254", "0x1257"]
    assert translate("abc: mov eax,123")["listing"][0]["address"] is None
    assert translate("0xffffffffffffffff: mov eax,1")["listing"][0]["address"] == "0xffffffffffffffff"
