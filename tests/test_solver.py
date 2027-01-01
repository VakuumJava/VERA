"""Real local toolchains when installed; no network or imported programs."""

import asyncio
import json
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from vera.app import app
from vera.models import SolverRequest
from vera.solver import runner as solver, sandbox as box

HEADERS = {"Authorization": "Bearer test-session-token-not-for-production"}


@pytest.fixture(scope="module")
def catalog():
    return {item["language"]: item for item in asyncio.run(solver.Solver().catalog())["runtimes"]}


def require(catalog, language):
    if not catalog[language]["ready"]:
        pytest.skip(catalog[language]["reason"])


def run_program(lang, code, stdin=""):
    output = []
    result = asyncio.run(solver.execute(lang, code, stdin, output.append))
    return result, *(
        "".join(i["text"] for i in output if i.get("channel") == channel) for channel in ("stdout", "stderr")
    )


@pytest.mark.parametrize(
    ("language", "source"),
    [
        ("python", "import z3, vera; from Crypto.Cipher import AES; print(vera.rol(int(input()),1))"),
        ("javascript", "console.log(require('./vera').rol8(+require('fs').readFileSync(0,'utf8'),1))"),
        (
            "c",
            '#include "vera.h"\n#include <stdio.h>\nint main(){unsigned n; if(scanf("%u",&n)!=1) return 1; printf("%u",rol8(n,1));}',
        ),
        (
            "cpp",
            '#include "vera.h"\n#include <iostream>\nint main(){unsigned n;std::cin>>n;std::cout<<(unsigned)rol8(n,1);}\n',
        ),
        (
            "rust",
            'mod vera; fn main(){let mut s=String::new();std::io::stdin().read_line(&mut s).unwrap();println!("{}",vera::rol8(s.trim().parse().unwrap(),1));}',
        ),
        ("lua", 'print(require("vera").rol8(io.read("*n"),1))'),
        (
            "java",
            "class Main {public static void main(String[] args){System.out.println(Integer.rotateLeft(new java.util.Scanner(System.in).nextInt(),1));}}",
        ),
    ],
)
def test_real_toolchains_and_stdin(catalog, language, source):
    require(catalog, language)
    result, stdout, stderr = run_program(language, source, "21\n")
    assert result["status"] == "ok", (result, stdout, stderr)
    assert stdout.strip() == "42" and not stderr


def test_fail_closed_without_isolation(monkeypatch, tmp_path):
    marker = tmp_path / "must-not-exist"
    monkeypatch.setattr(box, "BWRAP", tmp_path / "missing")
    assert not asyncio.run(solver.probe("python"))["ready"]
    with pytest.raises(box.Unavailable):
        run_program("python", f"open({str(marker)!r}, 'w')")
    assert not marker.exists()


def test_only_sandbox_files_private_environment_and_denied_network(catalog, monkeypatch):
    require(catalog, "python")
    monkeypatch.setenv("VERA_PRIVATE_TEST", "do-not-forward")
    result, stdout, stderr = run_program(
        "python",
        """
import os, socket
assert not any(k in os.environ for k in ["VERA_TOKEN", "VERA_PRIVATE_TEST", "VERA_DATA_DIR"])
assert os.listdir("/work") == ["solver.py"]
assert not any(os.path.exists("/"+name) for name in ("etc", "home", "mnt", "srv", "root", "run"))
for fn in (lambda:open("/work/new", "w"),lambda:open("/tmp/new", "w"),socket.socket):
    try:fn()
    except OSError:pass
    else:raise AssertionError("missing boundary")
print("private")
""",
    )
    assert result["status"] == "ok" and stdout == "private\n", stderr


def test_limits_errors_and_split_utf8(catalog, monkeypatch):
    require(catalog, "python")
    require(catalog, "c")
    result, stdout, stderr = run_program("c", "int main(){ bad syntax; }")
    assert result["phase"] == "compile" and result["status"] == "error" and "solver.c:1:" in stderr
    result, stdout, stderr = run_program(
        "python", "import sys; print('ok'); print('error',file=sys.stderr); sys.exit(3)"
    )
    assert (
        result["exit_code"] == 3 and result["status"] == "error" and stdout == "ok\n" and stderr == "error\n"
    )
    result, stdout, stderr = run_program(
        "python", "import os; os.write(1,b'a'*8191+b'\\xc3'); os.write(1,b'\\xa9')"
    )
    assert result["status"] == "ok" and stdout == "a" * 8191 + "é"
    result, stdout, stderr = run_program("python", "while True:print('Z'*2000)")
    assert result["status"] == "output_limit" and len(stdout.encode()) == solver.OUTPUT_LIMIT
    monkeypatch.setattr(box, "RUN_SECONDS", 1)
    result, stdout, stderr = run_program("python", "import time; time.sleep(20)")
    assert result["status"] == "timeout"
    with pytest.raises(ValueError, match="128 KiB"):
        run_program("python", "print(input())", "あ" * 65536)


def test_stream_cancel_cleans_up_and_allows_next_request(catalog):
    require(catalog, "python")

    async def check():
        local = solver.Solver()
        req = SolverRequest(
            id=uuid4().hex, language="python", source="import time;print('started');time.sleep(99)"
        )
        run = local.start(req)
        assert not local.start(req)
        events = []
        async for chunk in run.stream():
            events.extend(json.loads(line) for line in chunk.splitlines())
            if any(event.get("text") == "started\n" for event in events):
                local.stop(req.id)
        assert events[-1]["status"] == "stopped" and not local.active
        run = local.start(req)
        stream = run.stream()
        await anext(stream)
        await stream.aclose()
        await local.close()
        assert not local.active
        assert not local.stop(req.id)

    asyncio.run(asyncio.wait_for(check(), 3))


def test_api_rejects_paths_extra_flags_and_cross_origin_and_streams_locally(catalog):
    require(catalog, "python")
    body = {"language": "python", "source": "print(input().upper())", "stdin": "тест", "id": uuid4().hex}
    with TestClient(app) as client:
        assert client.post("/api/solver/run", json=body).status_code == 401
        assert client.get("/api/solver/runtimes").status_code == 401
        client.headers.update(HEADERS)
        assert (
            client.post("/api/solver/run", headers={"Origin": "https://other.invalid"}, json=body).status_code
            == 403
        )
        for field, value in (
            ("language", "/bin/sh"),
            ("path", "test"),
            ("args", ["-o", "foo"]),
            ("id", "invalid"),
        ):
            bad = client.post("/api/solver/run", json={**body, field: value})
            assert bad.status_code == 422 and body["source"] not in bad.text
        response = client.post("/api/solver/run", json=body)
        events = [json.loads(line) for line in response.iter_lines()]
        assert response.headers["cache-control"] == "no-store"
        assert events[-1]["status"] == "ok" and events[1]["text"] == "ТЕСТ\n"
        assert not client.post(f"/api/solver/{body['id']}/stop").json()["stopped"]


def test_failure_of_one_runtime_does_not_hide_others(monkeypatch):
    async def check(language, source, stdin, emit):
        if language == "java":
            raise RuntimeError("Java is not configured")
        emit({"type": "output", "channel": "stdout", "text": "VERA sample"})
        return {"status": "ok"}

    monkeypatch.setattr(solver, "execute", check)
    result = asyncio.run(solver.Solver().catalog())
    statuses = {r["language"]: r for r in result["runtimes"]}
    assert not statuses["java"]["ready"] and "not configured" in statuses["java"]["reason"]
    assert all(r["ready"] for k, r in statuses.items() if k != "java")


def test_editor_runtime_lazy_probe_deduplicates_and_expires(monkeypatch):
    observed = []

    async def check(name):
        observed.append(name)
        await asyncio.sleep(0.001)
        return {"language": name, "ready": True, "version": "test", "reason": None}

    async def verify():
        local = solver.Solver()
        result, second = await asyncio.gather(
            local.catalog(language="python"), local.catalog(language="python")
        )
        assert result == second and observed == ["python"]
        assert [v["language"] for v in result["runtimes"]] == ["python"]
        assert len((await local.catalog(language="c"))["runtimes"]) == 2
        local.checked_at["python"] -= 121
        assert [v["language"] for v in (await local.catalog(language="c"))["runtimes"]] == ["c"]
        await local.catalog(language="python")
        assert observed == ["python", "c", "python"]
        assert len((await local.catalog(refresh=True))["runtimes"]) == len(solver.PROBES)
        assert observed.count("python") == 3 and observed.count("c") == 2

    monkeypatch.setattr(solver, "probe", check)
    asyncio.run(verify())
