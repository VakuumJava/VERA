"""The optional assistant against a scripted server. No test opens a network connection."""

import asyncio
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from vera import jobs, listings, runtime
from vera.app import app
from vera.assistant import background, chat, review, settings
from vera.assistant.client import ChatClient
from vera.assistant.tools import run_tool
from vera.store.store import Store

HEADERS = {"Authorization": "Bearer test-session-token-not-for-production"}
CONFIG = {"endpoint": "http://127.0.0.1:8080/v1", "model": "local-model", "auto_review": False}
DETAIL = {
    "name": "transform",
    "address": "0x1000",
    "instructions": [{"address": "0x1000"}, {"address": "0x1004"}],
    "operations": [],
    "pseudocode": "return x + 1;",
}


def question(**changes):
    return chat.Question(
        **{
            "binary_id": "fixture",
            "address": "0x1000",
            "mode": "ANALYST",
            "message": "Explain",
            "consent": True,
            **changes,
        }
    )


def sse(*deltas):
    events = [f"data: {json.dumps({'choices': [{'delta': d}]})}\n\n" for d in deltas]
    return httpx.Response(
        200,
        content="".join([*events, 'data: {"choices":[],"usage":{}}\n\n', "data: [DONE]\n\n"]).encode(),
        headers={"content-type": "text/event-stream"},
    )


def scripted(replies, requests):
    replies = iter(replies)

    def answer(request):
        requests.append((request, json.loads(request.content)))
        return next(replies)

    return httpx.MockTransport(answer)


async def no_compute(*_):
    raise AssertionError("Reading the context must not start an analysis")


def ask(replies, requests, key="test-key"):
    async def collect():
        events = chat.ask(CONFIG, key, question(), DETAIL, no_compute, transport=scripted(replies, requests))
        return [event async for event in events]

    return asyncio.run(collect())


@pytest.mark.parametrize(
    "url",
    [
        "http://remote.example/v1",
        "https://key@example.com/v1",
        "https://example.com/v1?key=secret",
        "file:///etc/passwd",
    ],
)
def test_endpoint_refuses_unsafe_transport(url):
    with pytest.raises(ValueError):
        settings.checked_endpoint(url)


def test_only_a_local_service_works_without_a_key(monkeypatch):
    class Empty:
        def get_password(self, *_):
            return None

    def locked():
        raise RuntimeError("System credential store unavailable")

    remote = {**CONFIG, "endpoint": "https://models.example/v1"}
    monkeypatch.setattr(settings, "vault", Empty)
    assert settings.saved_key(CONFIG) == ""
    with pytest.raises(ValueError, match="API key"):
        settings.saved_key(remote)
    monkeypatch.setattr(settings, "vault", locked)
    assert settings.saved_key(CONFIG) == ""
    with pytest.raises(RuntimeError, match="unavailable"):
        settings.saved_key(remote)


def test_streamed_answer_with_a_tool_call_split_into_fragments():
    requests = []
    answer = "At 0x1000 it returns x + 1. 0x2000 is not part of it."
    events = ask(
        [
            sse(
                {"reasoning_content": "check 0x1000"},
                {"tool_calls": [{"index": 0, "id": "a", "function": {"name": "get_function"}}]},
                {"tool_calls": [{"index": 0, "function": {"arguments": "{"}}]},
                {"tool_calls": [{"index": 0, "function": {"arguments": "}"}}]},
            ),
            sse({"content": answer[:10]}, {"content": answer[10:]}),
        ],
        requests,
    )
    assert [e["type"] for e in events] == ["thinking", "tool", "tool", "delta", "delta", "done"]
    assert [e["status"] for e in events if e["type"] == "tool"] == ["started", "done"]
    done = events[-1]
    assert done["answer"] == answer and done["tools"][0]["name"] == "get_function"
    assert done["citations"] == [
        {"address": "0x1000", "in_context": True},
        {"address": "0x2000", "in_context": False},
    ]
    (first, body), (_, followup) = requests
    assert first.headers["authorization"] == "Bearer test-key"
    assert body["stream"] is True and body["model"] == "local-model"
    assert [m["role"] for m in followup["messages"]] == ["system", "user", "assistant", "tool"]


def test_a_server_that_does_not_stream_and_a_missing_key():
    requests = []
    reply = httpx.Response(200, json={"choices": [{"message": {"content": "Return at 0x1000."}}]})
    assert ask([reply], requests, key="")[-1]["answer"] == "Return at 0x1000."
    assert "authorization" not in requests[0][0].headers


def test_broken_arguments_are_reported_to_the_model_and_never_run():
    call = {"index": 0, "id": "a", "function": {"name": "get_function", "arguments": "{oops"}}
    requests = []
    done = ask([sse({"tool_calls": [call]}), sse({"content": "Sorry."})], requests)[-1]
    assert done["tools"] == []
    assert "not a JSON object" in requests[1][1]["messages"][-1]["content"]


def test_http_errors_and_endless_tool_use_stop_the_answer():
    with pytest.raises(RuntimeError, match="HTTP 401"):
        ask([httpx.Response(401)], [])
    call = {"index": 0, "id": "a", "function": {"name": "get_function", "arguments": "{}"}}
    with pytest.raises(RuntimeError, match="four-round limit"):
        ask([sse({"tool_calls": [call]}) for _ in range(4)], [])


def test_tools_cannot_leave_the_selected_function():
    for name, arguments in [("execute_shell", {"command": "id"}), ("get_function", {"address": "0x2000"})]:
        with pytest.raises(ValueError, match="outside"):
            asyncio.run(run_tool(name, arguments, DETAIL, no_compute))


def test_history_keeps_the_latest_messages_within_its_budget():
    messages = [{"role": "user", "content": str(i) * 3000} for i in range(10)]
    kept = chat.recent_history([*messages, {"role": "assistant", "content": " "}])
    assert [m["content"][0] for m in kept] == ["6", "7", "8", "9"]


def test_review_asks_for_json_and_reads_loose_fields():
    requests = []
    loose = {
        "summary": "Adds 9 at 0x1000. More.",
        "suspicious": False,
        "deobfuscation_notes": "No opaque branches.",
        "suggested_name": "not a name",
    }
    reply = httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(loose)}}]})
    client = ChatClient(CONFIG, "", scripted([reply], requests))
    result = review.read_function_review(asyncio.run(client.complete("System", "Question", 100)), DETAIL)
    assert requests[0][1]["response_format"] == {"type": "json_object"}
    assert result["structured"] and result["suspicious"] == "low"
    assert result["purpose"] == "Adds 9 at 0x1000."
    assert result["deobfuscation_notes"] == ["No opaque branches."]
    assert result["suggested_name"] is None


def test_review_reads_fenced_json_plain_text_and_addresses():
    fenced = (
        '```json\n{"summary":"XORs at 0x1000; 0xdead is outside.","purpose":"byte mask",'
        '"suspicious":"medium","deobfuscation_notes":["0x1004 folds"],"suggested_name":"mask_byte"}\n```'
    )
    result = review.read_function_review(fenced, DETAIL)
    assert (result["purpose"], result["suspicious"], result["suggested_name"]) == (
        "byte mask",
        "medium",
        "mask_byte",
    )
    assert [c["in_context"] for c in result["citations"]] == [True, True, False]
    plain = review.read_function_review("Just text.", DETAIL)
    assert plain["summary"] == "Just text." and not plain["structured"]
    assert plain["suspicious"] == "unknown"
    overview = review.read_file_review('{"summary":"Two.","themes":["a"],"notable":["0X1000","bad"]}')
    assert overview["notable"] == ["0x1000"] and overview["themes"] == ["a"]


def test_selection_prefers_telling_names_and_reads_small_files_whole():
    functions = [
        {"address": "0x2000", "name": "__libc_start", "size": 40},
        {"address": "0x3000", "name": "decrypt_key", "size": 120},
        {"address": "0x1000", "name": "main", "size": 400},
        {"address": "0x4000", "name": "puts", "size": 9, "external": True},
    ]
    chosen = review.select_functions(functions, {"entrypoint": "0x3000"}, limit=2)
    assert [f["name"] for f in chosen] == ["decrypt_key", "main"]
    assert len(review.select_functions(functions)) == 3


def test_nothing_is_sent_without_consent():
    with TestClient(app, headers=HEADERS) as client:
        response = client.post("/api/assistant/ask", json=question(consent=False).model_dump())
    assert response.status_code == 422 and "Approve sharing" in response.json()["detail"]


@pytest.fixture
def ready(monkeypatch, tmp_path):
    """A finished file in its own store, with the listing replaced by ``DETAIL``."""
    store = Store(tmp_path)
    binary = store.import_binary(store.create_project("Assistant")["id"], "fixture.elf", b"fixture")
    store.update_binary(binary["id"], "ready", {"format": "ELF", "entrypoint": "0x1000"})

    async def detail(_, address):
        return {**DETAIL, "address": address}

    monkeypatch.setattr(runtime, "store", store)
    monkeypatch.setattr(listings, "function_detail", detail)
    return store, binary


def test_chats_are_saved_continued_renamed_and_deleted(ready, monkeypatch):
    store, binary = ready
    store.save_setting(settings.SETTING, CONFIG)
    seen = []

    async def answer(config, key, request, detail, compute, history=()):
        seen.append(len(history))
        yield {"type": "delta", "content": "Returns at 0x1000."}
        if request.message == "Break":
            raise RuntimeError("Connection lost")
        yield {"type": "done", "answer": "Returns at 0x1000.", "tools": [], "citations": []}

    monkeypatch.setattr(settings, "saved_key", lambda _: "")
    monkeypatch.setattr(chat, "ask", answer)
    with TestClient(app, headers=HEADERS) as client:

        def send(message, chat_id=None):
            body = question(binary_id=binary["id"], message=message, chat_id=chat_id).model_dump()
            response = client.post("/api/assistant/ask", json=body)
            assert response.status_code == 200, response.text
            return [json.loads(line) for line in response.text.splitlines()]

        first = send("Explain this function")
        assert [e["type"] for e in first] == ["chat", "delta", "done"]
        chat_id = first[0]["chat_id"]
        send("Why?", chat_id)
        assert seen == [0, 2]
        assert send("Break", chat_id)[-1] == {"type": "error", "detail": "Connection lost"}
        url = f"/api/assistant/chats/{chat_id}"
        messages = client.get(url + "/messages").json()
        assert [m["role"] for m in messages] == ["user", "assistant"] * 3
        assert messages[1]["meta"]["citations"] == [{"address": "0x1000", "in_context": True}]
        assert messages[-1]["meta"]["stopped"] and messages[-1]["meta"]["error"] == "Connection lost"
        listed = client.get(f"/api/assistant/chats/{binary['id']}").json()
        assert [(c["title"], c["messages"]) for c in listed] == [("Explain this function", 6)]
        assert client.put(url, json={"title": " Renamed "}).json()["title"] == "Renamed"
        assert client.put(url, json={"title": " "}).status_code == 422
        assert client.delete(url).status_code == 200
        assert client.get(url + "/messages").status_code == 404


def test_review_runs_only_when_enabled_and_keeps_failures_visible(ready, monkeypatch):
    store, binary = ready
    functions = [
        {"address": "0x1000", "name": "main", "size": 300, "external": False},
        {"address": "0x2000", "name": "helper", "size": 80, "external": False},
    ]
    store.cache(binary["sha256"], "functions", {"functions": functions, "imagebase": 0})

    async def compute(kind, detail):
        if kind == "recover":
            raise ValueError("no recovered mapping")
        return {name: [1] if name == "simplifications" else [] for name in review.PROOFS}

    async def review_function(config, key, detail, evidence):
        if detail["address"] == "0x2000":
            raise RuntimeError("The service returned HTTP 500")
        assert evidence["simplifications"]["count"] == 1 and "no recovered" in evidence["errors"]
        return {"summary": "Returns.", "suspicious": "low"}

    async def review_file(config, key, metadata, findings):
        return {"summary": f"{len(findings)} read", "notable": []}

    monkeypatch.setattr(background, "compute", compute)
    monkeypatch.setattr(review, "review_function", review_function)
    monkeypatch.setattr(review, "review_file", review_file)

    async def run():
        store.save_setting(settings.SETTING, CONFIG)
        assert await background.start_if_enabled(binary["id"]) is None
        store.save_setting(settings.SETTING, {**CONFIG, "auto_review": True})
        job = await background.start_if_enabled(binary["id"])
        await jobs.tasks[job["id"]]
        assert await background.start_if_enabled(binary["id"]) is None, "A finished review is kept"

    asyncio.run(run())
    report = store.review(binary["id"])
    assert report["status"] == "complete" and report["progress"] == {"done": 2, "total": 2}
    assert report["overview"]["summary"] == "1 read"
    main, helper = report["functions"]
    assert main["evidence"]["simplifications"] == 1 and main["review"]["summary"] == "Returns."
    assert "HTTP 500" in helper["error"]
    assert "1 failed" in store.jobs()[0]["message"]


def test_chats_of_an_early_database_are_kept(tmp_path):
    store = Store(tmp_path)
    created = store.create_chat("binary", "Old question")
    store.add_message(created["id"], "user", "Hello")
    with store.db() as db:
        db.execute("ALTER TABLE chat_messages RENAME COLUMN chat_id TO thread_id")
        db.execute("ALTER TABLE chat_messages RENAME TO copilot_messages")
        db.execute("ALTER TABLE chats RENAME TO copilot_threads")
    reopened = Store(tmp_path)
    assert reopened.chats("binary")[0]["title"] == "Old question"
    assert reopened.chat_messages(created["id"])[0]["content"] == "Hello"
    assert reopened.create_chat("binary", "New question")["title"] == "New question"
