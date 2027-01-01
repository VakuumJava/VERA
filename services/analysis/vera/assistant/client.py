"""A small client for servers that speak the chat completions protocol."""

import json

import httpx

from vera.assistant.settings import checked_endpoint

MAX_REPLY = 1024 * 1024


class ChatClient:
    def __init__(self, config, key, transport=None):
        self.model = config["model"]
        self.url = checked_endpoint(config["endpoint"]) + "/chat/completions"
        self.headers = {"Authorization": f"Bearer {key}"} if key else {}
        self.transport = transport

    def _connect(self):
        return httpx.AsyncClient(
            timeout=httpx.Timeout(connect=15, read=180, write=30, pool=15),
            follow_redirects=False,
            trust_env=False,
            transport=self.transport,
        )

    async def complete(self, system, question, max_tokens):
        """One JSON answer without tools."""
        payload = {
            "model": self.model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": question}],
            "max_tokens": max_tokens,
            "response_format": {"type": "json_object"},
        }
        async with (
            self._connect() as client,
            client.stream("POST", self.url, headers=self.headers, json=payload) as response,
        ):
            _check_status(response)
            message = _message(await _read_all(response))
        return message.get("content") or ""

    async def stream(self, messages, tools, max_tokens=4096):
        """Yield ``thinking`` and ``delta`` events, then one ``message`` with the whole reply."""
        payload = {
            "model": self.model,
            "messages": messages,
            "max_tokens": max_tokens,
            "tools": [{"type": "function", "function": tool} for tool in tools],
            "stream": True,
        }
        answer, calls = "", {}
        async with (
            self._connect() as client,
            client.stream("POST", self.url, headers=self.headers, json=payload) as response,
        ):
            _check_status(response)
            async for delta in _deltas(response):
                thinking = delta.get("reasoning_content") or delta.get("reasoning")
                if isinstance(thinking, str) and thinking:
                    yield {"type": "thinking", "content": thinking}
                text = delta.get("content")
                if isinstance(text, str) and text:
                    answer += text
                    yield {"type": "delta", "content": text}
                for position, piece in enumerate(delta.get("tool_calls") or []):
                    _collect_call(calls, piece, piece.get("index", position))
        yield {"type": "message", "content": answer, "calls": [calls[index] for index in sorted(calls)]}


def _check_status(response):
    if response.status_code >= 300:
        raise RuntimeError(
            f"The service returned HTTP {response.status_code}; check endpoint, model and credentials"
        )


async def _read_all(response):
    raw = bytearray()
    async for chunk in response.aiter_bytes():
        raw.extend(chunk)
        if len(raw) > MAX_REPLY:
            raise RuntimeError("The reply exceeded 1 MiB")
    return raw


def _message(raw):
    try:
        return json.loads(raw)["choices"][0]["message"]
    except (KeyError, IndexError, TypeError, ValueError) as exc:
        raise RuntimeError("The service returned an unsupported response format") from exc


async def _deltas(response):
    if "application/json" in response.headers.get("content-type", ""):
        # Some servers ignore ``stream`` and answer at once.
        yield _message(await _read_all(response))
        return
    async for line in response.aiter_lines():
        line = line.strip()
        if not line.startswith("data:"):
            continue
        data = line[5:].strip()
        if data == "[DONE]":
            return
        try:
            event = json.loads(data)
        except ValueError:
            continue
        if error := event.get("error"):
            reason = error.get("message") if isinstance(error, dict) else error
            raise RuntimeError(f"The service reported an error: {str(reason)[:300]}")
        for choice in event.get("choices") or []:
            yield choice.get("delta") or {}


def _collect_call(calls, piece, index):
    """Tool calls arrive in fragments: the id and name once, the arguments in parts."""
    call = calls.setdefault(index, {"id": f"call_{index}", "name": "", "arguments": ""})
    function = piece.get("function") or {}
    call["id"] = piece.get("id") or call["id"]
    call["name"] = function.get("name") or call["name"]
    call["arguments"] += function.get("arguments") or ""
