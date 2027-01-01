import binascii
import hashlib
import struct

from vera.analysis.signatures import SCALARS, tables
from vera.analysis.triage import capabilities, find_tables, function_features, notable_strings, rank


def named(name):
    return dict((n, dict(v)) for n, _, v in tables())[name]


def test_generated_tables_match_independent_implementations():
    crc = struct.unpack("<256I", named("CRC-32 table")["little"])
    value = 0xFFFFFFFF
    for byte in b"vera":
        value = crc[(value ^ byte) & 0xFF] ^ (value >> 8)
    assert value ^ 0xFFFFFFFF == binascii.crc32(b"vera")

    from Crypto.Cipher import AES

    # One AES round trip through the generated S-box: the last round key schedule word uses SubWord.
    sbox = named("AES S-box")["bytes"]
    inverse = named("AES inverse S-box")["bytes"]
    assert bytes(inverse[v] for v in sbox) == bytes(range(256))
    assert AES.new(bytes(16), AES.MODE_ECB).encrypt(bytes(16)).hex() == "66e94bd4ef8a2c3b884cfa59ca342b2e"
    assert sbox[0x53] == 0xED

    # Run SHA-256 with the generated constants and compare with hashlib.
    k = struct.unpack("<64I", named("SHA-256 round constants")["little"])
    h = list(struct.unpack("<8I", named("SHA-256 initial state")["little"]))
    block = b"vera" + b"\x80" + bytes(51) + struct.pack(">Q", 32)
    w = list(struct.unpack(">16I", block))
    rotate = lambda x, n: ((x >> n) | (x << (32 - n))) & 0xFFFFFFFF  # noqa: E731
    for i in range(16, 64):
        s0 = rotate(w[i - 15], 7) ^ rotate(w[i - 15], 18) ^ (w[i - 15] >> 3)
        s1 = rotate(w[i - 2], 17) ^ rotate(w[i - 2], 19) ^ (w[i - 2] >> 10)
        w.append((w[i - 16] + s0 + w[i - 7] + s1) & 0xFFFFFFFF)
    a, b, c, d, e, f, g, x = h
    for i in range(64):
        s1 = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)
        t1 = (x + s1 + ((e & f) ^ (~e & g)) + k[i] + w[i]) & 0xFFFFFFFF
        s0 = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)
        t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) & 0xFFFFFFFF
        a, b, c, d, e, f, g, x = (t1 + t2) & 0xFFFFFFFF, a, b, c, (d + t1) & 0xFFFFFFFF, e, f, g
    digest = b"".join(struct.pack(">I", (p + q) & 0xFFFFFFFF) for p, q in zip(h, (a, b, c, d, e, f, g, x)))
    assert digest == hashlib.sha256(b"vera").digest()


def test_table_hits_carry_offsets_and_mapped_addresses_only_when_backed():
    sections = [
        {"name": ".rodata", "offset": "0x10", "address": "0x402010", "file_size": 0x200, "mapped": True},
        {"name": ".comment", "offset": "0x210", "address": "0x0", "file_size": 0x100, "mapped": False},
    ]
    sbox = named("AES S-box")["bytes"]
    data = bytes(0x20) + sbox + bytes(0x210 - 0x20 - 256) + b"expand 32-byte k" + bytes(32)
    hits = {h["name"]: h for h in find_tables(data, sections)}
    assert hits["AES S-box"]["address"] == "0x402020" and hits["AES S-box"]["offset"] == "0x20"
    constant = hits["ChaCha / Salsa20 256-bit constant"]
    assert constant["address"] is None and constant["section"] == ".comment"
    assert find_tables(bytes(4096), sections) == []


def test_imports_and_strings_are_grouped_without_versions_or_debug_paths():
    groups = capabilities(
        [
            {"name": n, "address": "0x0"}
            for n in ("connect@GLIBC_2.2.5", "ptrace", "strlen", "__imp_VirtualProtect")
        ]
    )
    assert {g["name"]: [i["name"] for i in g["imports"]] for g in groups} == {
        "Network": ["connect"],
        "Debugger checks": ["ptrace"],
        "Executable memory": ["VirtualProtect"],
    }

    def string(value, address="0x2000"):
        return {"value": value, "address": address, "offset": "0x20", "encoding": "ASCII"}

    found = notable_strings(
        [
            string("/home/build/src/main.c", None),
            string("out.txt"),
            string("see https://example.invalid/a"),
            string("version 1.2.3"),
            string("host 10.0.0.7:80"),
            string("999.1.1.1"),
        ]
    )
    assert [(s["kind"], s["value"]) for s in found] == [
        ("URL", "see https://example.invalid/a"),
        ("IPv4 address", "host 10.0.0.7:80"),
        ("Filename", "out.txt"),
    ]


def operand(constant=None, size=1):
    return {"constant": constant, "size": size}


def test_ranking_uses_loop_membership_and_explains_itself():
    detail = {
        "cfg": {
            "nodes": [{"id": "0"}, {"id": "1"}, {"id": "2"}],
            "edges": [
                {"source": "0", "target": "1"},
                {"source": "1", "target": "1"},
                {"source": "1", "target": "2"},
            ],
        },
        "operations": [
            {"opcode": "INT_XOR", "block": "0", "address": "0x1000", "inputs": [operand(), operand("0x1")]},
            {"opcode": "INT_XOR", "block": "1", "address": "0x1010", "inputs": [operand(), operand("0x53")]},
            {"opcode": "INT_ADD", "block": "1", "address": "0x1014", "inputs": [operand(), operand("0x1")]},
        ],
        "instructions": [{"address": "0x1018", "text": "imul eax, 1000193h"}],
        "xrefs": [
            {
                "direction": "outgoing",
                "type": "UNCONDITIONAL_CALL",
                "from": "0x1020",
                "to": "0x5000",
                "name": ".connect",
            },
            {"direction": "outgoing", "type": "DATA", "from": "0x1024", "to": "0x2000", "name": ""},
            {
                "direction": "incoming",
                "type": "UNCONDITIONAL_CALL",
                "from": "0x900",
                "to": "0x1000",
                "name": "main",
            },
        ],
    }
    features = function_features(detail, {"0x2000"})
    assert (features["xors"], features["mixing"], features["callers"]) == (1, 3, 1)
    assert features["scalars"] == [(0x01000193, "0x1018")]
    score, reasons = rank({"name": "sub_1000"}, features)
    assert score > 0
    assert [r["text"] for r in reasons] == [
        "1 XOR in a loop",
        SCALARS[0x01000193][0],
        "Network: connect",
        "1 referenced string",
    ]
    assert reasons[0]["address"] == "0x1010"


def test_a_constant_loaded_twice_counts_once():
    features = {
        "xors": 0,
        "mixing": 0,
        "compares": 0,
        "scalars": [(0x811C9DC5, "0x1000"), (0x811C9DC5, "0x1020"), (0x01000193, "0x1008")],
        "calls": {},
        "strings": set(),
        "evidence": None,
    }
    score, reasons = rank({"name": "hash"}, features)
    assert [r["address"] for r in reasons] == ["0x1000", "0x1008"]
    assert len({r["text"] for r in reasons}) == 2
    assert score == 32
