import random
import shutil
import subprocess
import pytest
from pydantic import ValidationError
from vera.models import PipelineRequest, Transform
from vera.analysis.inverter import apply, generate, invert, run_pipeline, verify


@pytest.mark.parametrize("op", ["xor", "add", "sub", "not", "rol", "ror"])
@pytest.mark.parametrize("value", [0, 1, 7, 8, 17, 128, 255])
def test_all_byte_values_round_trip(op, value):
    operations = [Transform(op=op, value=value)]
    data = bytes(range(256))
    forward, _ = apply(data, operations)
    restored, _ = apply(forward, invert(operations))
    assert restored == data
    assert verify(operations)["status"] == "proven"


def test_composition_order_and_overflow():
    pipeline = [Transform(op="xor", value=0x53), Transform(op="add", value=17), Transform(op="rol", value=3)]
    assert [x.op for x in invert(pipeline)] == ["ror", "sub", "xor"]
    data = bytes(range(256))
    assert apply(apply(data, pipeline)[0], invert(pipeline))[0] == data
    assert apply(b"\xff", [Transform(op="add", value=1)])[0] == b"\x00"
    assert apply(b"\x00", [Transform(op="sub", value=1)])[0] == b"\xff"


def test_permutation_lookup_and_reverse():
    rng = random.Random(42)
    table = list(range(256))
    rng.shuffle(table)
    permutation = list(range(256))
    rng.shuffle(permutation)
    operations = [
        Transform(op="lookup", table=table),
        Transform(op="permutation", table=permutation),
        Transform(op="reverse"),
    ]
    assert verify(operations)["round_trip"]
    data = bytes(range(256))
    assert apply(apply(data, operations)[0], invert(operations))[0] == data


@pytest.mark.parametrize(
    "operation",
    [
        Transform(op="lookup", table=[0] * 256),
        Transform(op="permutation", table=[0, 0, 2]),
        Transform(op="permutation", table=[]),
    ],
)
def test_rejects_information_loss(operation):
    with pytest.raises(ValueError):
        invert([operation])


def test_rejects_unknown_hash_and_invalid_input():
    with pytest.raises(ValidationError):
        Transform(op="sha256")
    with pytest.raises(ValueError, match="hexadecimal"):
        run_pipeline(PipelineRequest(data="not hex", operations=[]))
    with pytest.raises(ValueError, match="requires"):
        apply(b"\x01", [Transform(op="permutation", table=[1, 0])])


@pytest.mark.parametrize("language", ["python", "c", "rust"])
def test_generated_inverse_executes_in_independent_runtime(tmp_path, language):
    operations = [
        Transform(op="xor", value=83),
        Transform(op="add", value=255),
        Transform(op="rol", value=3),
        Transform(op="reverse"),
        Transform(op="lookup", table=list(reversed(range(256)))),
        Transform(op="permutation", table=[3, 0, 2, 1]),
        Transform(op="not"),
    ]
    original = bytes([0, 127, 128, 255])
    encoded = apply(original, operations)[0]
    code = generate(invert(operations), language)
    if language == "python":
        scope = {}
        exec(code, scope)  # Only deterministic code emitted for this local test fixture.
        assert scope["vera_inverse"](encoded) == original
    elif language == "c":
        if not shutil.which("gcc"):
            pytest.skip("GCC unavailable")
        source = tmp_path / "inverse.c"
        source.write_text(
            code
            + f"\nint main(void) {{ uint8_t data[] = {{{','.join(map(str, encoded))}}}; uint8_t expected[] = {{0,127,128,255}}; if(!vera_inverse(data,4)) return 2; for(int i=0;i<4;i++) if(data[i]!=expected[i]) return 1; return 0; }}"
        )
        subprocess.run(
            ["gcc", "-Wall", "-Wextra", "-Werror", str(source), "-o", str(tmp_path / "inverse")], check=True
        )
        subprocess.run([str(tmp_path / "inverse")], check=True)
    else:
        if not shutil.which("rustc"):
            pytest.skip("Rust compiler unavailable")
        source = tmp_path / "inverse.rs"
        source.write_text(
            code
            + f"\nfn main() {{ assert_eq!(vera_inverse(&{list(encoded)!r}).unwrap(), vec![0,127,128,255]); }}"
        )
        subprocess.run(["rustc", "--edition=2021", str(source), "-o", str(tmp_path / "inverse")], check=True)
        subprocess.run([str(tmp_path / "inverse")], check=True)
