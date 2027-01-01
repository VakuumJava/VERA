from vera.analysis.intelligence import analyze_function


def value(key, constant=None, size=1, text=None):
    return {
        "id": key,
        "text": text or key,
        "size": size,
        "constant": hex(constant) if constant is not None else None,
        "space": "constant" if constant is not None else "unique",
    }


def operation(key, opcode, inputs, output=None, block="0", address=None):
    return {
        "id": key,
        "address": address or f"0x{0x1000 + int(key):x}",
        "block": block,
        "opcode": opcode,
        "inputs": inputs,
        "output": output,
    }


def details(ops, cfg=None, address="0x1000"):
    return {
        "name": "fixture",
        "address": address,
        "operations": ops,
        "instructions": [],
        "cfg": cfg or {"nodes": [{"id": "0", "address": address, "end": address}], "edges": []},
    }


def test_mba_addition_rewrite_is_proven():
    x, y = value("x", size=4, text="x"), value("y", size=4, text="y")
    ops = [
        operation("1", "INT_XOR", [x, y], value("t1", size=4)),
        operation("2", "INT_AND", [x, y], value("t2", size=4)),
        operation("3", "INT_MULT", [value("two", 2, 4), value("t2", size=4)], value("t3", size=4)),
        operation("4", "INT_ADD", [value("t1", size=4), value("t3", size=4)], value("out", size=4)),
    ]
    result = analyze_function(details(ops))
    rewrite = next(s for s in result["simplifications"] if s["id"] == "4")
    assert rewrite["after"] in {"x + y", "y + x"}
    assert rewrite["before"] == "(x ^ y) + 0x2 * (x & y)"
    assert rewrite["verification"] == "proven"
    assert rewrite["width"] == 32
    assert rewrite["address"] == "0x1004"


def test_mba_or_difference_rewrite_is_proven():
    x, y = value("x", size=4, text="x"), value("y", size=4, text="y")
    ops = [
        operation("1", "INT_OR", [y, x], value("t1", size=4)),
        operation("2", "INT_MULT", [value("two", 2, 4), value("t1", size=4)], value("t2", size=4)),
        operation("3", "INT_XOR", [y, x], value("t3", size=4)),
        operation("4", "INT_SUB", [value("t2", size=4), value("t3", size=4)], value("out", size=4)),
    ]
    result = analyze_function(details(ops))
    rewrite = next(s for s in result["simplifications"] if s["id"] == "4")
    assert rewrite["after"] in {"x + y", "y + x"}
    assert rewrite["verification"] == "proven"


def test_a_sum_of_three_values_is_shown_completely():
    a, b, c = (value(name, size=4) for name in "abc")
    ops = [
        operation("1", "INT_ADD", [a, b], value("t1", size=4)),
        operation("2", "INT_ADD", [value("t1", size=4), c], value("t2", size=4)),
        operation("3", "INT_ADD", [value("t2", size=4), value("five", 5, 4)], value("t3", size=4)),
        operation("4", "INT_SUB", [value("t3", size=4), value("five", 5, 4)], value("out", size=4)),
    ]
    rewrites = analyze_function(details(ops))["simplifications"]
    assert [(item["id"], item["after"]) for item in rewrites] == [("4", "a + b + c")]


def test_a_comparison_loses_its_offset_but_keeps_its_form():
    x = value("x", size=4)
    ops = [
        operation("1", "INT_SUB", [x, value("one", 1, 4)], value("t1", size=4)),
        operation("2", "INT_EQUAL", [value("t1", size=4), value("zero", 0, 4)], value("same", size=1)),
        # A single bit is already readable. Z3 would write it as a bit range.
        operation("3", "INT_AND", [x, value("bit", 0x10, 4)], value("t2", size=4)),
        operation("4", "INT_NOTEQUAL", [value("t2", size=4), value("zero", 0, 4)], value("set", size=1)),
    ]
    rewrites = analyze_function(details(ops))["simplifications"]
    assert [(item["id"], item["before"], item["after"]) for item in rewrites] == [
        ("2", "(x - 0x1) == 0", "x == 0x1")
    ]


def test_affine_xor_chain_is_not_rewritten():
    x = value("x", size=1, text="x")
    ops = [
        operation("1", "INT_XOR", [x, value("key", 0x53, 1)], value("t1", size=1)),
        operation("2", "INT_ADD", [value("t1", size=1), value("addend", 0x11, 1)], value("out", size=1)),
    ]
    result = analyze_function(details(ops))
    assert result["simplifications"] == []
    assert result["opaque_predicates"] == []
    assert result["unreachable_blocks"] == []


def opaque_ops():
    x = value("x", size=1, text="x")
    ops = [
        operation("1", "INT_ADD", [x, value("one", 1, 1)], value("t1", size=1)),
        operation("2", "INT_MULT", [x, value("t1", size=1)], value("t2", size=1)),
        operation("3", "INT_AND", [value("t2", size=1), value("one2", 1, 1)], value("t3", size=1)),
        operation(
            "4",
            "INT_EQUAL",
            [value("t3", size=1), value("zero", 0, 1)],
            value("cond", size=1),
            address="0x1010",
        ),
        operation(
            "5",
            "CBRANCH",
            [
                {
                    "id": "ram:1020:8",
                    "text": "(ram, 0x1020, 8)",
                    "size": 8,
                    "constant": None,
                    "space": "ram",
                },
                value("cond", size=1),
            ],
            None,
            address="0x1010",
        ),
    ]
    cfg = {
        "nodes": [
            {"id": "0", "address": "0x1000", "end": "0x1010", "instructions": [{}, {}]},
            {"id": "1", "address": "0x1014", "end": "0x1014", "instructions": [{}]},
            {"id": "2", "address": "0x1020", "end": "0x1020", "instructions": []},
        ],
        "edges": [{"source": "0", "target": "1"}, {"source": "0", "target": "2"}],
    }
    return ops, cfg


def test_opaque_predicate_proves_dead_block():
    ops, cfg = opaque_ops()
    result = analyze_function(details(ops, cfg))
    predicate = next(p for p in result["opaque_predicates"] if p["address"] == "0x1010")
    assert predicate["verification"] == "proven"
    assert predicate["condition_value"] == "nonzero"
    assert predicate["condition"] == "(x * (x + 0x1) & 0x1) == 0"
    assert predicate["taken"] == "2"
    assert predicate["dead_blocks"] == ["1"]
    dead = next(b for b in result["unreachable_blocks"] if b["block"] == "1")
    assert dead["address"] == "0x1014"
    assert dead["instructions"] == 1
    assert "0x1010" in dead["reason"]


def test_clear_branch_is_an_opaque_predicate():
    cond = value("cond", 1, 1)
    ops = [
        operation(
            "1",
            "CBRANCH",
            [
                {
                    "id": "ram:1020:8",
                    "text": "(ram, 0x1020, 8)",
                    "size": 8,
                    "constant": None,
                    "space": "ram",
                },
                cond,
            ],
            None,
            address="0x1010",
        )
    ]
    cfg = {
        "nodes": [
            {"id": "0", "address": "0x1000", "end": "0x1010", "instructions": []},
            {"id": "1", "address": "0x1014", "end": "0x1014", "instructions": []},
            {"id": "2", "address": "0x1020", "end": "0x1020", "instructions": []},
        ],
        "edges": [{"source": "0", "target": "1"}, {"source": "0", "target": "2"}],
    }
    result = analyze_function(details(ops, cfg))
    predicate = result["opaque_predicates"][0]
    assert predicate["condition_value"] == "nonzero"
    assert predicate["dead_blocks"] == ["1"]
    assert [b["block"] for b in result["unreachable_blocks"]] == ["1"]


def test_state_machine_dispatcher_is_labelled_heuristic():
    states = [
        value("s0", 0, 4, "state"),
        value("s1", 1, 4, "state"),
        value("s2", 2, 4, "state"),
        value("s3", 3, 4, "state"),
    ]
    ops = [
        operation(
            "10",
            "MULTIEQUAL",
            states,
            value("phi", size=4, text="state"),
            block="3",
            address="0x1030",
        ),
        operation(
            "11",
            "INT_EQUAL",
            [value("phi", size=4, text="state"), value("c1", 1, 4)],
            value("e1", size=1),
            block="4",
        ),
        operation(
            "12",
            "INT_EQUAL",
            [value("phi", size=4, text="state"), value("c2", 2, 4)],
            value("e2", size=1),
            block="5",
        ),
        operation(
            "13",
            "INT_EQUAL",
            [value("phi", size=4, text="state"), value("c3", 3, 4)],
            value("e3", size=1),
            block="6",
        ),
    ]
    cfg = {
        "nodes": [
            {"id": "3", "address": "0x1030", "end": "0x1030", "instructions": []},
            {"id": "4", "address": "0x1040", "end": "0x1040", "instructions": []},
        ],
        "edges": [
            {"source": "3", "target": "4"},
            {"source": "4", "target": "3"},
        ],
    }
    result = analyze_function(details(ops, cfg, address="0x1030"))
    machine = result["state_machines"][0]
    assert machine["verification"] == "heuristic"
    assert machine["variable"] == "state"
    assert machine["states"] == ["0x0", "0x1", "0x2", "0x3"]
    assert len(machine["comparisons"]) == 3
    assert "not proof of obfuscation" in machine["assumptions"][0]
