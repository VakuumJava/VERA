"""The optional assistant: settings, chats, streamed answers and the review of a file."""

import asyncio
import json

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse

from vera import listings, runtime
from vera.api.guard import private
from vera.assistant import background, chat, settings
from vera.assistant.tools import function_context
from vera.engines.compute import compute

router = APIRouter(prefix="/api", dependencies=private)


@router.get("/assistant/config")
def get_config():
    return runtime.store.setting(settings.SETTING)


@router.put("/assistant/config")
def save_config(request: settings.AssistantConfig):
    return settings.save_config(runtime.store, request)


@router.get("/assistant/context/{binary_id}/{address}")
async def preview_context(binary_id: str, address: str):
    """Exactly what a question about this function would send."""
    return function_context(await listings.function_detail(binary_id, address))


@router.get("/assistant/chats/{binary_id}")
def list_chats(binary_id: str):
    runtime.store.digest(binary_id)
    return runtime.store.chats(binary_id)


@router.post("/assistant/chats")
def create_chat(request: chat.NewChat):
    runtime.store.digest(request.binary_id)
    return runtime.store.create_chat(**request.model_dump())


@router.put("/assistant/chats/{chat_id}")
def change_chat(chat_id: str, request: chat.ChatChanges):
    return runtime.store.update_chat(chat_id, **request.model_dump(exclude_unset=True))


@router.delete("/assistant/chats/{chat_id}")
def delete_chat(chat_id: str):
    runtime.store.delete_chat(chat_id)
    return {"deleted": True}


@router.get("/assistant/chats/{chat_id}/messages")
def list_messages(chat_id: str):
    return runtime.store.chat_messages(chat_id)


def open_chat(request, detail):
    """The chat this question belongs to and what was said in it so far."""
    if not request.chat_id:
        title = request.message.strip().splitlines()[0][:80] or detail["name"]
        created = runtime.store.create_chat(
            request.binary_id, title, detail["address"], detail["name"], request.mode
        )
        return created, []
    known = runtime.store.chat(request.chat_id)
    if known["binary_id"] != request.binary_id:
        raise ValueError("Chat belongs to a different binary")
    return known, runtime.store.chat_messages(known["id"])


class Answer:
    """Collects a streamed answer and saves it, also when it stops halfway."""

    def __init__(self, request, config, detail, chat_id):
        self.request, self.config, self.detail, self.chat_id = request, config, detail, chat_id
        self.text, self.result = "", {}

    def add(self, event):
        if event["type"] == "delta":
            self.text += event["content"]
        elif event["type"] == "done":
            self.text, self.result = event["answer"], event

    def save(self, *, stopped=None):
        if stopped and not self.text.strip():
            return
        meta = {
            "mode": self.request.mode,
            "address": self.detail["address"],
            "name": self.detail["name"],
            "model": self.config.get("model"),
            "verification": chat.HYPOTHESIS,
            "citations": self.result.get("citations") or chat.cited_addresses(self.text, self.detail),
            "tools": self.result.get("tools", []),
        }
        if stopped:
            meta |= {"stopped": True, "error": stopped[:500]}
        runtime.store.add_message(self.chat_id, "assistant", self.text, meta)
        runtime.store.update_chat(
            self.chat_id,
            function_address=self.detail["address"],
            function_name=self.detail["name"],
            mode=self.request.mode,
        )


def _line(event):
    return json.dumps(event, separators=(",", ":")) + "\n"


@router.post("/assistant/ask")
async def ask(request: chat.Question):
    if not request.consent:
        raise ValueError("Approve sharing this function's context with the configured service")
    config = await asyncio.to_thread(runtime.store.setting, settings.SETTING)
    if not config:
        raise ValueError("Set up the assistant first")
    detail = await listings.function_detail(request.binary_id, request.address)
    key = await asyncio.to_thread(settings.saved_key, config)
    opened, history = await asyncio.to_thread(open_chat, request, detail)
    asked = {"mode": request.mode, "address": request.address}
    await asyncio.to_thread(runtime.store.add_message, opened["id"], "user", request.message, asked)
    answer = Answer(request, config, detail, opened["id"])

    async def stream():
        yield _line(
            {
                "type": "chat",
                "chat_id": opened["id"],
                "title": opened["title"],
                "address": detail["address"],
                "name": detail["name"],
            }
        )
        try:
            async for event in chat.ask(config, key, request, detail, compute, history=history):
                answer.add(event)
                yield _line(event)
            await asyncio.to_thread(answer.save)
        except asyncio.CancelledError:
            answer.save(stopped="Stopped before completion")
            raise
        except Exception as exc:
            await asyncio.to_thread(answer.save, stopped=str(exc))
            yield _line({"type": "error", "detail": str(exc)[:1000]})

    return StreamingResponse(
        stream(), media_type="application/x-ndjson", headers={"Cache-Control": "no-store"}
    )


@router.get("/binaries/{binary_id}/review")
def get_review(binary_id: str):
    runtime.store.digest(binary_id)
    return runtime.store.review(binary_id)


@router.post("/binaries/{binary_id}/review")
async def start_review(binary_id: str):
    job = await background.start(binary_id)
    if job is None:
        raise HTTPException(409, "A review of this file is already running")
    return job
