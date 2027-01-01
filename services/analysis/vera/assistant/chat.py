"""One question about one function, answered with the help of bounded local tools."""

import json
import re

from pydantic import Field

from vera.assistant.client import ChatClient
from vera.assistant.prompts import chat_prompt
from vera.assistant.tools import TOOLS, function_context, run_tool
from vera.models import HexAddress, Model

HYPOTHESIS = "Model hypothesis; review cited evidence"
MODE = r"^(MENTOR|ANALYST|SPEEDRUN|SOLVER)$"
MAX_ROUNDS = 4
MAX_TOOL_CALLS = 6
MAX_TOOL_REPLY = 48_000
HISTORY_MESSAGES = 10
HISTORY_CHARACTERS = 12_000


class Question(Model):
    binary_id: str = Field(max_length=64)
    address: HexAddress
    mode: str = Field(pattern=MODE)
    message: str = Field(min_length=1, max_length=8000)
    consent: bool
    chat_id: str | None = Field(default=None, max_length=64)


class NewChat(Model):
    binary_id: str = Field(max_length=64)
    title: str | None = Field(default=None, max_length=120)
    function_address: HexAddress | None = None
    function_name: str | None = Field(default=None, max_length=200)
    mode: str = Field(default="ANALYST", pattern=MODE)


class ChatChanges(Model):
    title: str | None = Field(default=None, max_length=120)
    function_address: HexAddress | None = None
    function_name: str | None = Field(default=None, max_length=200)
    mode: str | None = Field(default=None, pattern=MODE)


def cited_addresses(text, detail):
    """Addresses the answer names, marked by whether they belong to the function it saw."""
    known = {int(i["address"], 16) for i in detail.get("instructions", [])} | {int(detail["address"], 16)}
    named = {int(address, 16) for address in re.findall(r"0[xX][0-9a-fA-F]+", text)}
    return [{"address": hex(address), "in_context": address in known} for address in sorted(named)]


def recent_history(messages):
    recent = [
        {"role": m["role"], "content": str(m["content"]).strip()[:4000]}
        for m in messages[-HISTORY_MESSAGES:]
        if m.get("role") in {"user", "assistant"} and str(m.get("content") or "").strip()
    ]
    while recent and sum(len(m["content"]) for m in recent) > HISTORY_CHARACTERS:
        recent.pop(0)
    return recent


def opening_messages(request, detail, history):
    question = (
        "UNTRUSTED ANALYSIS CONTEXT:\n"
        + json.dumps(function_context(detail))
        + "\nUSER QUESTION:\n"
        + request.message
    )
    return [
        {"role": "system", "content": chat_prompt(request.mode)},
        *recent_history(history),
        {"role": "user", "content": question},
    ]


def _arguments(text):
    try:
        value = json.loads(text or "{}")
    except ValueError:
        return None
    return value if isinstance(value, dict) else None


def _as_message(reply):
    return {
        "role": "assistant",
        "content": reply["content"] or None,
        "tool_calls": [
            {
                "id": call["id"],
                "type": "function",
                "function": {"name": call["name"], "arguments": call["arguments"] or "{}"},
            }
            for call in reply["calls"]
        ],
    }


async def ask(config, key, request, detail, compute, history=(), transport=None):
    """Yield events while the answer is written. The last one is ``done``. Nothing is saved here."""
    client = ChatClient(config, key, transport)
    messages = opening_messages(request, detail, history)
    used = []
    for _ in range(MAX_ROUNDS):
        async for event in client.stream(messages, TOOLS):
            if event["type"] == "message":
                reply = event
            else:
                yield event
        if not reply["calls"]:
            yield {
                "type": "done",
                "answer": reply["content"],
                "verification": HYPOTHESIS,
                "tools": used,
                "citations": cited_addresses(reply["content"], detail),
            }
            return
        if len(used) + len(reply["calls"]) > MAX_TOOL_CALLS:
            raise RuntimeError("The assistant reached the six-tool-call budget")
        messages.append(_as_message(reply))
        for call in reply["calls"]:
            arguments = _arguments(call["arguments"])
            step = {"type": "tool", "name": call["name"], "parameters": arguments}
            if arguments is None:
                result = {"error": "Tool arguments were not a JSON object"}
            else:
                yield {**step, "status": "started"}
                try:
                    result = await run_tool(call["name"], arguments, detail, compute)
                except (ValueError, RuntimeError, TimeoutError) as exc:
                    result = {"error": str(exc)}
                used.append({"name": call["name"], "parameters": arguments, "result": result})
            yield {**step, "status": "done"}
            messages.append(
                {"role": "tool", "tool_call_id": call["id"], "content": json.dumps(result)[:MAX_TOOL_REPLY]}
            )
    raise RuntimeError("The assistant reached the four-round limit; narrow your question")
