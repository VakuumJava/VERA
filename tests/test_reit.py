import asyncio
import base64
import random

import pytest
from Crypto.Cipher import AES
from fastapi.testclient import TestClient

from vera.app import app
from vera.kit import vera
from vera.reit.inverse import analyze
from vera.solver.runner import execute, probe


@pytest.mark.parametrize("width", [8, 16, 32, 64])
def test_word_chain_reverses_nested_and_wrapping_arithmetic(width):
    source = """m = 0x53
                mixed = (x ^ m) + 9
                scaled = (mixed * 13) & MASK
                out = ror(scaled, 3)
                out = 12 - out
                out = -~out
                out = bswap(out)"""
    mask = (1 << width) - 1
    source = source.replace("MASK", hex(mask))
    rng = random.Random(width)
    for original in [0, 1, mask, mask // 2, *[rng.getrandbits(width) for _ in range(34)]]:
        mixed = ((original ^ 0x53) + 9) * 13 & mask
        rotated = (mixed >> 3 | mixed << (width - 3)) & mask
        expected = int.from_bytes(((-~(12 - rotated)) & mask).to_bytes(width // 8, "big"), "little")
        result = analyze(source, width=width, target=hex(expected), start_line=8)
        assert result["verified"] and int(result["value"], 16) == original
        assert result["input_name"] == "x" and result["output_name"] == "out"
        assert result["trace"][0]["line"] == 14 and result["trace"][-1]["line"] == 9
        assert result["trace"][-1]["after"] == result["value"]


def test_word_exhaustive_examples_and_lines():
    src = "const uint8_t y = (uint8_t)(x ^ 0x53U);\ny = ((y >> 5) | (y << 3)); y += 7;"
    for x in range(256):
        y = (((x ^ 0x53) << 3 | (x ^ 0x53) >> 5) + 7) & 255
        r = analyze(src, target=f"0b{y:b}")
        assert int(r["value"], 16) == x
        assert [s["line"] for s in r["trace"]] == [2, 2, 1]
    assert analyze("x += 1", target=" 0000 ")["value"] == "0xff"
    assert analyze("return x ^ 255", target="0x00")["value"] == "0xff"


def test_assembly_preserves_exact_addresses_without_executing():
    src = "0x140004213: mov eax, edi\n0x140004216: xor eax, 0x538a9f3d\n0x140004219: rol eax, 5\nadd eax, 0x11\nret"
    r = analyze(src, mode="assembly", target="0x7153ef9b", start_line=13)
    assert r["width"] == 32 and r["input_name"] == "edi" and r["value"] == "0x00000041"
    assert r["trace"][-1]["address"] == "0x140004216" and r["trace"][-1]["line"] == 14
    assert (
        analyze("add w0, w0, #17\neor w0, w0, #0xff\nret", mode="assembly", target="0xad")["value"]
        == "0x00000041"
    )
    assert (
        analyze("xorl $0x53, %eax\naddl $0x11, %eax", mode="assembly", target="0x23")["value"] == "0x00000041"
    )


@pytest.mark.parametrize(
    "source",
    [
        "x &= 15",
        "x *= 14",
        "x ^= y",
        "x = hash(x)",
        "x ^= x",
        "x ^= 1\nx = 0",
        "x += 4\nreturn y",
        "x |= 1",
        "x = x << 3 | (y >> 5)",
        "x *= 2\nx //= 2",
        "x = 2\nx ^= 8",
        "x = rol(x,3,16)",
        "x = (uint16_t)(x + 3)",
        "x = a(x) + 1",
        "while x: x -= 1",
        "x += 1\nbreak",
        "x = ~x\nx += b'xx'",
        "x = 4 / x",
        "x += 0x1ffffffffffffffff",
        "x = 2000000 ** x",
        "x = ([x for x in range(200)])[0]",
        "x += 1\n" * 65,
    ],
)
def test_rejects_lossy_unknown_or_non_arithmetic_selection(source):
    with pytest.raises(ValueError):
        analyze(source, target="8")


def test_selection_is_never_executed(tmp_path):
    example = tmp_path / "touched"
    with pytest.raises(ValueError, match="Line 42"):
        analyze(f'x ^= 123\nopen("{example}", "w")', start_line=41)
    assert not example.exists()


def test_rejects_irreversible_assembly():
    for source in (
        "mov eax, 8",
        "xor eax, eax",
        "add eax, edi",
        "shr al, 3",
        "movzx eax, dl",
        "mov al, bl\nadd al, 4\nxor cl, 3",
    ):
        with pytest.raises(ValueError):
            analyze(source, mode="assembly")


def test_bytes_reverse_sequence_and_format_validation():
    mask = bytes.fromhex("12345678")
    source = """
        x = xor_bytes(x, key)
        x = add8(x, 3)
        x = sub8(x, 4)
        x = rol8(x, 2)
        x = ror8(x, 7)
        x = x[::-1]
        x = base64.b64encode(x)
        x = binascii.hexlify(x)
    """
    for original in (bytes(range(256)), b"VERA", b"\0\0", b""):
        v = bytes((((c ^ mask[i % 4]) - 1) & 255) for i, c in enumerate(original))
        target = base64.b64encode(bytes(((b << 3) | (b >> 5)) & 255 for b in v)[::-1]).hex().encode()
        r = analyze(source, mode="bytes", target=target.hex(), key_hex=mask.hex())
        assert r["value"] == original.hex() and r["verified"] and r["requires_key"]
        assert mask.hex() not in r["code"]
    with pytest.raises(ValueError, match="Line 1"):
        analyze("x = b64encode(x)", mode="bytes", target="6162")
    with pytest.raises(ValueError, match="differs"):
        analyze("x = hexlify(x)", mode="bytes", target="4142")
    with pytest.raises(ValueError, match="byte mask"):
        analyze("x = xor_bytes(x, 256)", mode="bytes", target="aa")


def test_known_gcm_keys_authenticated_before_restoration():
    source = "x = xor_bytes(x, 90)\nx = aes_gcm_encrypt(x, key)\nx = rol8(x, 3)\nx = x[::-1]"
    only = analyze(source, mode="bytes")
    assert only["value"] is None and not only["verified"] and only["requires_key"]
    for length in (16, 24, 32):
        key = bytes(range(length))
        original = "Сова".encode()
        nonce = bytes(range(12))
        ct, tag = AES.new(key, AES.MODE_GCM, nonce=nonce).encrypt_and_digest(bytes(b ^ 90 for b in original))
        data = bytes(((b << 3) | (b >> 5)) & 255 for b in (nonce + ct + tag))[::-1]
        r = analyze(source, mode="bytes", target=data.hex(), key_hex=key.hex())
        assert r["verified"] and bytes.fromhex(r["value"]) == original
        assert key.hex() not in str(r) and [p["line"] for p in r["trace"]] == [4, 3, 2, 1]
        with pytest.raises(ValueError, match="authentication failed"):
            analyze(source, mode="bytes", target=data.hex(), key_hex="11" * length)
        with pytest.raises(ValueError, match="authentication failed"):
            analyze(source, mode="bytes", target=(bytes([data[0] ^ 1]) + data[1:]).hex(), key_hex=key.hex())
        with pytest.raises(ValueError, match="known key"):
            analyze(source, mode="bytes", target=data.hex())
    with pytest.raises(ValueError, match="16, 24 or 32"):
        analyze(source, mode="bytes", target="00", key_hex="00")


@pytest.mark.parametrize("output", ["-1", "0x100", "0b2", "1.0", " ", "0xf;print()"])
def test_wrong_width_or_input_type(output):
    with pytest.raises(ValueError):
        analyze("x ^= 0x12", target=output)


def test_generated_solvers_run_in_real_python():
    if not (runtime := asyncio.run(probe("python")))["ready"]:
        pytest.skip(runtime["reason"])
    key = bytes(range(16))
    data = vera.aes_gcm_encrypt(vera.xor_bytes(b"VERA", 90), key)
    examples = [
        analyze("x ^= 0x6b; x += 10; x = -~x; x = rol(x,3); x *= 7; x = bswap(x)", width=64, target="0xf00d"),
        analyze("xor al, 41\nrol al, 1\nsub al, 3", mode="assembly", target="0x63"),
        analyze(
            "data = xor_bytes(data,90)\ndata = aes_gcm_encrypt(data, key)\ndata = data[::-1]",
            mode="bytes",
            key_hex=key.hex(),
            target=data[::-1].hex(),
        ),
        analyze(
            "x = xor_bytes(x, key)\nx = b64encode(rol8(x, 6))",
            mode="bytes",
            target=base64.b64encode(b"test").hex(),
            key_hex=key.hex(),
        ),
    ]
    for result in examples:
        events = []
        run = asyncio.run(
            execute("python", result["code"], result["target"] + "\n" + key.hex() + "\n", events.append)
        )
        assert run["status"] == "ok", events
        assert "".join(e["text"] for e in events if e.get("channel") == "stdout").strip() == result["value"]


def test_reit_api_respects_session_and_redacts_fields():
    with TestClient(app) as client:
        assert client.post("/api/reit", json={"source": "x ^= 5"}).status_code == 401
        client.headers.update({"Authorization": "Bearer test-session-token-not-for-production"})
        result = client.post("/api/reit", json={"source": "x ^= 2", "target": "0"})
        assert result.status_code == 200 and result.json()["value"] == "0x02"
        assert result.headers["cache-control"] == "no-store"
        wrong = client.post("/api/reit", json={"source": "x &= 4", "target": "7"})
        assert wrong.status_code == 422 and "Line 1" in wrong.json()["detail"]
        invalid = client.post("/api/reit", json={"source": "x += 2", "key_hex": "noecho" * 125})
        assert invalid.status_code == 422 and "noecho" not in invalid.text


def test_byte_comprehensions_use_the_iterator_and_preserve_width():
    original = bytes(range(256))
    target = bytes((((b ^ 0x53) * 5) + 17) & 255 for b in original)[::-1]
    source = """m = 0x53
    data = bytes((b ^ m) for b in raw)
    data = bytearray([((v*5)+17) & 0xff for v in data])
    out = bytes(reversed(data))"""
    result = analyze(source, mode="bytes", target=target.hex())
    assert result["input_name"] == "raw" and result["output_name"] == "out"
    assert result["value"] == original.hex() and result["verified"]
    assert [step["line"] for step in result["trace"]] == [4, 3, 3, 2]
    assert "0xcd" in result["code"]
    if asyncio.run(probe("python"))["ready"]:
        events = []
        run = asyncio.run(execute("python", result["code"], target.hex(), events.append))
        assert run["status"] == "ok", events
        assert "".join(e["text"] for e in events if e.get("channel") == "stdout").strip() == original.hex()


@pytest.mark.parametrize(
    "body",
    [
        "b + 1 for b in raw",
        "(b*2)&255 for b in raw",
        "b ^ 300 for b in raw",
        "b ^ v for b in raw",
        "b ^ 5 for b in raw if b",
        "b ^ 5 for b in raw for c in raw",
        "other ^ 5 for b in raw",
    ],
)
def test_non_bijective_byte_comprehensions_rejected(body):
    with pytest.raises(ValueError):
        analyze("x = bytes(" + body + ")", mode="bytes")


@pytest.mark.parametrize(
    "language,source",
    [
        ("python", "x ^= 0x5a\nx = rol(x, 3)\nx = (x + 0x17) & 0xff"),
        ("c", "x ^= 0x5a;\nx = rol8(x, 3);\nx += 0x17;"),
        ("cpp", "x ^= 0x5a;\nx = rol8(x, 3);\nx += 0x17;"),
        ("javascript", "x ^= 0x5a;\nx = rol8(x, 3);\nx = (x + 0x17) & 0xff;"),
        ("rust", "x ^= 0x5a;\nx = vera::rol8(x, 3);\nx = x.wrapping_add(0x17);"),
        ("java", "x ^= 0x5a;\nx = ((x << 3) | (x >> 5)) & 255;\nx = (x + 0x17) & 255;"),
        ("lua", "x = x ~ 0x5a\nx = vera.rol8(x, 3)\nx = (x + 0x17) & 0xff"),
    ],
)
def test_editor_language_examples(language, source):
    restored = analyze(source, language=language, target="0xef", start_line=12)
    assert restored["verified"] and restored["value"] == "0x41"
    assert [s["line"] for s in restored["trace"]] == [14, 13, 12]


def test_rust_wrapping_and_lua_exponentiation_are_distinct():
    selected = "y = x.rotate_left(2).wrapping_add(13).wrapping_mul(5).wrapping_sub(7).swap_bytes();"
    assert analyze(selected, language="rust", target="0x53")["value"] == "0x41"
    assert analyze("x = !x;", language="rust", target="1")["value"] == "0xfe"
    assert analyze("x=~x -- comment", language="lua", target="1")["value"] == "0xfe"
    with pytest.raises(ValueError, match="XOR uses"):
        analyze("x = x ^ 90", language="lua", target="0xef")
    with pytest.raises(ValueError, match="unsigned constant"):
        analyze("x = x.wrapping_add(257);", language="rust", target="0")
    with pytest.raises(ValueError, match="preprocessor"):
        analyze("#if 0\nx ^= 42;\n#endif", language="c", target="12")
    with pytest.raises(ValueError, match="32 bits"):
        analyze("x ^= 42;", width=64, language="javascript", target="0")
    assert (
        analyze("x = ((x << 3) | (x >>> 5)) & 255;", language="javascript", target="0x0a")["value"] == "0x41"
    )


@pytest.mark.parametrize("length", [0, 1, 255, 256, 257, 8192])
def test_byte_lookup_boundary_and_position_dependent_steps(length):
    data = bytes((i * 127 + 31) % 256 for i in range(length))
    key = b"VERA!"
    masked = bytes(c ^ key[i % len(key)] for i, c in enumerate(data))
    mixed = bytes((((c ^ 83) * 5) + 7) % 256 for c in masked)
    rotated = bytes(((c << 3) | (c >> 5)) & 255 for c in mixed)
    target = bytes((31 - ~(-c)) & 255 for c in rotated)[::-1]
    src = """mask = (1 << 8) - 1
    x = xor_bytes(raw, key)
    x = bytes((((v ^ (0x50+3)) * 5) + 7) % 256 for v in x)
    x = rol8(x, 3)
    x = bytes(mask & (31 - ~(-v)) for v in x)
    out = x[::-1]"""
    result = analyze(src, mode="bytes", target=target.hex(), key_hex=key.hex())
    assert result["verified"] and result["value"] == data.hex()
    trace = result["trace"]
    assert trace[0]["before"] == target.hex() and trace[-1]["after"] == data.hex()
    assert trace[-1]["before"] == masked.hex()
    assert next(s["after"] for s in trace if s["line"] == 4) == mixed.hex()
    assert all(first["after"] == second["before"] for first, second in zip(trace, trace[1:]))


@pytest.mark.parametrize("width", [8, 16, 32, 64])
def test_constant_expressions_full_masks_and_modulo(width):
    source = f"""bits = {width}
    mask = (1 << bits) - 1
    y = mask & (x + (2 * 3 + 1))
    y = (y ^ (0x20 | 3)) % (1 << bits)
    out = (y << 3) | (y >> (bits - 3))"""
    result = analyze(
        source, width=width, target=hex((6 ^ 35) << 3 & ((1 << width) - 1) | (37 >> (width - 3)))
    )
    assert result["verified"] and int(result["value"], 16) == (1 << width) - 1
    assert [s["line"] for s in result["trace"]] == [5, 4, 3]


@pytest.mark.parametrize(
    "source",
    [
        "x ^= 1 << 1000000",
        "x ^= (1 << 60) * (1 << 60)",
        "x ^= 1 << -1",
        "x ^= (-1) >> 2",
        "x = (x+3) % 128",
        "x = (x+3) % 257",
        "x = ((1<<7) - 1) & (x ^ 90)",
        "x = x + (3 ** 5)",
    ],
)
def test_rejects_unbounded_constants_and_partial_moduli(source):
    with pytest.raises(ValueError, match="Line 80"):
        analyze(source, start_line=80, target="0")
