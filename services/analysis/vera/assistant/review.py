"""A first look at the most telling functions of a file: which to pick and how to read the answers."""

import json
import re

from vera.assistant.chat import HYPOTHESIS, cited_addresses
from vera.assistant.client import ChatClient
from vera.assistant.prompts import FILE_REVIEW, FUNCTION_REVIEW
from vera.assistant.tools import function_context

LIMIT = 12
PROOFS = ("simplifications", "opaque_predicates", "unreachable_blocks", "state_machines")

ENTRY_NAME = re.compile(r"(^|_)main($|_)|wmain|WinMain")
TELLING_NAME = re.compile(
    r"main|entry|start|init|decrypt|encrypt|obfusc|xor|encode|decode|transform|crypt|"
    r"key|auth|verify|check|unpack|pack|compress|hash|parse|validate|loader",
    re.I,
)
LIBRARY_PREFIXES = (
    "__libc_",
    "__GI_",
    "__gnu_",
    "_dl_",
    "std::",
    "type..",
    "runtime.",
    "go:",
    "go.",
    "_start",
    "frame_dummy",
    "deregister_tm_clones",
    "register_tm_clones",
    "__do_global_dtors_aux",
)


def _score(function, entry):
    name, size = function.get("name") or "", int(function.get("size") or 0)
    score = 0.0
    if entry and function["address"].lower() == str(entry).lower():
        score += 120
    if ENTRY_NAME.search(name):
        score += 80
    if TELLING_NAME.search(name):
        score += 40
    if name.startswith(LIBRARY_PREFIXES):
        score -= 35
    if size >= 8:
        score += min(size, 20000) / 1000
    if size > 60000:
        score -= 10
    return score


def select_functions(functions, metadata=None, limit=LIMIT):
    """A bounded, repeatable choice. A file with few functions is read whole."""
    own = [f for f in functions if f.get("address") and not f.get("external")]
    if len(own) <= limit:
        return own
    entry = (metadata or {}).get("entrypoint")
    return sorted(own, key=lambda f: (-_score(f, entry), -int(f.get("size") or 0), int(f["address"], 16)))[
        :limit
    ]


def local_evidence(detail, intelligence=None, recovered=None, error=None):
    """What the local passes found, short enough to send along with the function."""
    evidence = {
        "instructions": len(detail.get("instructions", [])),
        "blocks": len((detail.get("cfg") or {}).get("nodes", [])),
        "operations": len(detail.get("operations", [])),
    }
    if intelligence:
        for name in PROOFS:
            items = intelligence.get(name) or []
            evidence[name] = {"count": len(items), "sample": items[:4]}
        evidence["explanation"] = str(intelligence.get("explanation") or "")[:1600]
        evidence["limits"] = intelligence.get("limits")
    if recovered is not None:
        evidence["recover"] = json.dumps(recovered)[:3500]
    if error:
        evidence["errors"] = error[:1000]
    return evidence


def json_object(text):
    """The object inside an answer, even when the model wrapped it in a code fence."""
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        value = json.loads(text[start : end + 1])
    except ValueError:
        return None
    return value if isinstance(value, dict) else None


def _text(value, limit):
    if isinstance(value, list):
        value = " ".join(item for item in value if isinstance(item, str))
    return value.strip()[:limit] if isinstance(value, str) else ""


def _texts(value, count, limit):
    items = [value] if isinstance(value, str) else value if isinstance(value, list) else []
    return [str(i).strip()[:limit] for i in items if isinstance(i, (str, int, float)) and str(i).strip()][
        :count
    ]


def _level(value):
    if isinstance(value, bool):
        return "high" if value else "low"
    level = str(value or "").strip().lower()
    return level if level in {"low", "medium", "high"} else "unknown"


def _identifier(value):
    name = _text(value, 200)
    return name if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{1,48}", name) else None


def read_function_review(answer, detail):
    value = json_object(answer)
    fields = value or {}
    # Models often rename the summary, so the closest field stands in for it.
    summary = (
        next(
            (
                t
                for k in ("summary", "purpose", "behavior", "description")
                if (t := _text(fields.get(k), 4000))
            ),
            "",
        )
        if value
        else answer.strip()[:4000]
    )
    first_sentence = re.split(r"(?<=[.!?])\s+", summary, maxsplit=1)[0][:240] if value else ""
    return {
        "summary": summary,
        "purpose": _text(fields.get("purpose"), 400) or first_sentence,
        "suspicious": _level(fields.get("suspicious")),
        "deobfuscation_notes": _texts(fields.get("deobfuscation_notes"), 6, 500),
        "suggested_name": _identifier(fields.get("suggested_name")),
        "citations": cited_addresses(answer, detail)[:30],
        "verification": HYPOTHESIS,
        "structured": value is not None,
    }


def read_file_review(answer):
    value = json_object(answer)
    fields = value or {}
    notable = [
        hex(int(a, 16))
        for a in _texts(fields.get("notable"), 40, 40)
        if re.fullmatch(r"0[xX][0-9a-fA-F]{1,16}", a)
    ]
    return {
        "summary": _text(fields.get("summary"), 5000) if value else answer.strip()[:4000],
        "themes": _texts(fields.get("themes"), 8, 200),
        "notable": notable[:12],
        "verification": HYPOTHESIS,
        "structured": value is not None,
    }


async def review_function(config, key, detail, evidence, transport=None):
    context = function_context(detail, code=10000, instructions=60, operations=40, xrefs=30)
    question = (
        "UNTRUSTED FUNCTION CONTEXT:\n"
        + json.dumps(context)
        + "\nLOCAL TOOL EVIDENCE (proven or heuristic as labeled):\n"
        + json.dumps(evidence)
        + "\nExplain what this function does. Notes about possible deobfuscation must reference actual addresses."
    )
    answer = await ChatClient(config, key, transport).complete(FUNCTION_REVIEW, question, max_tokens=1100)
    return read_function_review(answer, detail)


async def review_file(config, key, metadata, findings, transport=None):
    evidence = {
        **{k: metadata.get(k) for k in ("format", "architecture", "bits", "entrypoint")},
        "findings": [
            {
                "address": f["address"],
                "name": f["name"],
                "summary": f["review"]["summary"][:500],
                "suspicious": f["review"]["suspicious"],
                "proven_rewrites": f["evidence"]["simplifications"],
            }
            for f in findings
        ],
    }
    question = (
        "FILE EVIDENCE (local tool counts are proven; summaries are model hypotheses):\n"
        + json.dumps(evidence)
        + "\nSummarize the likely purpose of the file, recurring themes and which addresses deserve attention first."
    )
    answer = await ChatClient(config, key, transport).complete(FILE_REVIEW, question, max_tokens=700)
    return read_file_review(answer)
