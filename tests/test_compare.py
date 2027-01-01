from vera.analysis.compare import match_functions, normalized, similarity


def fn(name, body, calls=(), prefix=""):
    lines = body.split(";")
    return {
        "name": name,
        "size": len(lines) * 4,
        "bytes": prefix + body,
        "text": body,
        "mnemonics": [line.split()[0] for line in lines],
        "count": len(lines),
        "blocks": 1,
        "calls": list(calls),
    }


LOOP = "push rbp;mov rbp, rsp;xor eax, eax;add eax, 1;cmp eax, 9;jl loc;pop rbp;ret"
EDITED = "push rbp;mov rbp, rsp;xor eax, eax;add eax, 2;cmp eax, 9;jl loc;nop;pop rbp;ret"


def test_layout_labels_are_removed_but_constants_are_kept():
    assert normalized("jmp short loc_1243") == "jmp loc"
    assert normalized('lea rdi, aEncflagTxt; "encflag.txt"') == "lea rdi, aEncflagTxt"
    assert normalized("call sub_401000") == normalized("call sub_7FF0")
    assert normalized("xor eax, 53h") != normalized("xor eax, 54h")


def test_names_win_over_content_and_generated_names_never_match():
    left = {"0x1": fn("parse", LOOP), "0x2": fn("sub_2", "mov eax, 1;ret")}
    right = {"0x9": fn("parse", EDITED), "0x8": fn("sub_2", "xor ecx, ecx;ret")}
    pairs, finished = match_functions(left, right)
    assert finished and pairs == {"0x1": ("0x9", "name", False)}


def test_call_position_links_a_stripped_callee():
    left = {"0x1": fn("main", LOOP, ["0x2"]), "0x2": fn("sub_2", LOOP + ";leave")}
    right = {"0x5": fn("main", LOOP, ["0x6"]), "0x6": fn("sub_6", EDITED + ";leave;hlt")}
    pairs, _ = match_functions(left, right)
    assert pairs["0x2"] == ("0x6", "callers", False)


def test_equal_stubs_are_paired_in_order_and_marked_ambiguous():
    stub = "endbr64;jmp off"
    left = {"0x1": fn("sub_1", stub, prefix="a"), "0x2": fn("sub_2", stub, prefix="b")}
    right = {"0x3": fn("sub_3", stub, prefix="c"), "0x4": fn("sub_4", stub, prefix="d")}
    pairs, _ = match_functions(left, right)
    assert pairs == {"0x1": ("0x3", "instructions", True), "0x2": ("0x4", "instructions", True)}


def test_similarity_threshold_leaves_unrelated_functions_unmatched():
    other = "sub rsp, 8;call puts;test eax, eax;jz loc;mov edi, 1;call exit;add rsp, 8;ret"
    pairs, _ = match_functions({"0x1": fn("sub_1", LOOP)}, {"0x2": fn("sub_2", other)})
    assert pairs == {}
    pairs, _ = match_functions({"0x1": fn("sub_1", LOOP)}, {"0x2": fn("sub_2", EDITED)})
    assert pairs["0x1"][1] == "similarity"
    assert 0.55 < similarity(fn("a", LOOP), fn("b", EDITED)) < 1
