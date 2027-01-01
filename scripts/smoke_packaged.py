"""Exercise the packaged service outside the repository with real engine results."""

import argparse
from contextlib import ExitStack
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from websockets.sync.client import connect

parser = argparse.ArgumentParser()
parser.add_argument("--runtime", type=Path, required=True)
parser.add_argument("--fixture", type=Path, help="Trusted synthetic transform-O0 or byte-map fixture")
parser.add_argument(
    "--solver-only", action="store_true", help="Check the editor runtimes and REIT without a project"
)
args = parser.parse_args()
if not args.solver_only and not args.fixture:
    parser.error("Pass the synthetic --fixture or choose --solver-only.")
runtime, fixture = args.runtime.resolve(), args.fixture and args.fixture.resolve()
token = secrets.token_hex(32)
with socket.socket() as listener:
    listener.bind(("127.0.0.1", 0))
    port = listener.getsockname()[1]


def request(path, data=None, raw=None, content_type="application/json", method=None):
    payload = raw if raw is not None else json.dumps(data).encode() if data is not None else None
    query = urllib.request.Request(
        f"http://127.0.0.1:{port}/api{path}",
        data=payload,
        headers={"Authorization": f"Bearer {token}", "Content-Type": content_type},
        method=method,
    )
    try:
        reply = urllib.request.urlopen(query, timeout=90)
    except urllib.error.HTTPError as exc:
        raise RuntimeError(f"{path}: {exc.code} {exc.read(500).decode(errors='replace')}") from exc
    with reply as response:
        if response.headers.get_content_type() == "application/x-ndjson":
            return [json.loads(line) for line in response]
        return json.load(response)


def check_solver():
    first = request("/solver/runtimes?language=python")
    assert [tool["language"] for tool in first["runtimes"]] == ["python"]
    tools = request("/solver/runtimes")
    available = {item["language"]: item["version"] for item in tools["runtimes"] if item["ready"]}
    mapped = request(
        "/reit",
        {
            "source": "int f(void) { if (x[0]==a[1] && x[1]==a[0]) return 1; return 0; }",
            "target": "00ff",
        },
    )
    assert mapped["verified"] and mapped["value"] == "ff00"
    assert mapped["permutation"]["order"] == [1, 0]
    key = bytes(range(16)).hex()
    target = "27939ba5d678586067a87055d6f74232a5588946d8d0c8c0b8b0a8a098908880"
    result = request(
        "/reit",
        {
            "mode": "bytes",
            "source": "x = xor_bytes(x, 90)\nx = aes_gcm_encrypt(x, key)\nx = rol8(x, 3)\nx = x[::-1]",
            "target": target,
            "key_hex": key,
        },
    )
    assert result["value"] == "56455241" and result["verified"] and key not in result["code"]
    if os.name == "nt":
        assert not available, tools["runtimes"]
        print("REIT verified. Linux Solver execution unavailable as expected on Windows.")
        return
    assert "python" in available, tools["runtimes"]
    run = request(
        "/solver/run",
        {
            "id": secrets.token_hex(16),
            "language": "python",
            "source": result["code"],
            "stdin": target + "\n" + key,
        },
    )
    assert run[-1]["status"] == "ok", run
    assert "".join(e["text"] for e in run if e.get("channel") == "stdout").strip() == result["value"]
    print(
        json.dumps(
            {
                "REIT": "authenticated example replayed",
                "indexed_comparisons": "passed",
                "generated_python": "passed",
                "runtimes": available,
            }
        )
    )


def import_fixture(project):
    boundary = secrets.token_hex(16)
    head = (
        f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="fixture.elf"\r\n'
        "Content-Type: application/octet-stream\r\n\r\n"
    )
    return request(
        f"/projects/{project['id']}/binaries",
        raw=head.encode() + fixture.read_bytes() + f"\r\n--{boundary}--\r\n".encode(),
        content_type=f"multipart/form-data; boundary={boundary}",
    )["binary"]


def check_without_ida():
    """Everything that reads the file itself works without the decompiler."""
    prefix = f"/binaries/{import_fixture(request('/projects', {'name': 'Без IDA'}))['id']}"
    for _ in range(300):
        state = request(prefix)
        if state["metadata"]:
            break
        time.sleep(0.2)
    metadata, original = state["metadata"], fixture.read_bytes()
    assert metadata and metadata["format"] == "ELF", state
    assert any(f["name"] == "main" for f in metadata["functions"]) and metadata["strings"]
    assert request(prefix + "/hex?offset=0&length=4")["bytes"] == "7f454c46"
    hits = request(prefix + "/search", {"kind": "bytes", "query": "7f 45 4c 46"})
    assert hits["items"][0]["offset"] == "0x0"
    changed = request(prefix + "/patches", {"edits": [{"offset": "0x10", "bytes": "aabb"}]})
    assert changed["items"][0]["original"] == original[16:18].hex()
    main = next(f["address"] for f in metadata["functions"] if f["name"] == "main")
    typed = request(prefix + "/code", {"address": main, "text": "xor eax, eax; ret"})
    assert typed["bytes"].replace(" ", "").startswith("31c0c3"), typed
    print("Import, strings, bytes, search, patches and the assembler passed without IDA.")


with tempfile.TemporaryDirectory(prefix="vera-проверка-") as temporary, ExitStack() as resources:
    env = {**os.environ, "VERA_TOKEN": token, "VERA_PORT": str(port), "VERA_DATA_DIR": temporary}
    env.pop("PYTHONPATH", None)
    if os.name == "nt":
        system = Path(os.environ["SystemRoot"])
        env.update(
            PATH=os.pathsep.join(map(str, [system / "System32", system])),
            USERPROFILE=temporary,
            APPDATA=str(Path(temporary) / "Roaming"),
            LOCALAPPDATA=str(Path(temporary) / "Local"),
        )
    command = [str(runtime)]
    if os.name == "nt" and runtime.name.lower() in {"python.exe", "pythonw.exe"}:
        command.extend(["-I", "-B", "-X", "utf8", "-m", "vera"])
    with (Path(temporary) / "service.log").open("wb") as log:
        process = subprocess.Popen(command, cwd=temporary, env=env, stdout=log, stderr=log)
        try:
            for _ in range(150):
                try:
                    request("/health")
                    break
                except OSError:
                    if process.poll() is not None:
                        raise RuntimeError(
                            f"Packaged service exited with code {process.returncode} before startup."
                        )
                    time.sleep(0.2)
            else:
                raise TimeoutError("Packaged service did not become ready within 30 seconds.")
            socket_client = resources.enter_context(
                connect(
                    f"ws://127.0.0.1:{port}/api/events",
                    origin="http://tauri.localhost" if os.name == "nt" else "tauri://localhost",
                )
            )
            socket_client.send(json.dumps({"token": token}))
            assert json.loads(socket_client.recv())["type"] == "connected"
            if args.solver_only or os.name == "nt":
                check_solver()
            if args.solver_only:
                raise SystemExit(0)
            if os.name == "nt" and not (env.get("IDA_INSTALL_DIR") or env.get("IDADIR")):
                check_without_ida()
                print(
                    "IDA Pro is not bundled. Set IDA_INSTALL_DIR to a licensed IDA Pro 9.5 "
                    "with idalib to verify decompilation."
                )
                raise SystemExit(0)
            assembly = request(
                "/assembly", {"source": "movzbl %dil,%eax\naddl $1,%eax\nretq", "preview": "example"}
            )
            assert assembly["calculation"]["solutions"][0]["value"] == "0x42"
            assert "uint32_t compute(uint8_t dil)" in assembly["code"]
            optimized = request(
                "/assembly",
                {
                    "source": "0x1254: xor edi,0x53\n0x1257: lea eax,[rdi+0x11]\nret",
                    "calculation": {"value_id": "line:2", "target": "0x23"},
                },
            )
            example = optimized["calculation"]["solutions"][0]
            assert example["inputs"] == {"input:edi": "0x41"}
            assert example["trace"][-1]["address"] == "0x1257"
            project = request("/projects", {"name": "Packaged runtime verification"})
            binary = import_fixture(project)
            prefix = f"/binaries/{binary['id']}"
            for _ in range(240):
                state = request(prefix)
                if state["status"] in {"ready", "partial", "error"}:
                    break
                time.sleep(1)
            assert state["status"] == "ready", state.get("error")
            functions = request(prefix + "/functions")
            if fixture.name == "byte-map":
                target = next(f for f in functions if f["name"] == "main")
                detail = request(prefix + "/functions/" + target["address"])
                mapped = request(
                    "/reit",
                    {
                        "source": detail["pseudocode"].rstrip(),
                        "mode": "bytes",
                        "language": "c",
                        "origin": {"binary_id": binary["id"], "function_address": target["address"]},
                    },
                )
                assert mapped["verified"], mapped["permutation"].get("lookup_error")
                assert bytes.fromhex(mapped["value"]) == b"VERA!!"
                print("IDA Pro main and REIT byte-map passed with file-backed bytes.")
                raise SystemExit(0)
            target = next(f for f in functions if f["name"] == "transform_byte")
            selected = prefix + "/functions/" + target["address"]
            detail = request(selected)
            assert "0x53" in detail["pseudocode"]
            assert "compute(" in detail["return_source"]["code"]
            assert any(token.get("value_id") for token in detail["line_map"])
            solved = request(
                selected + "/value", {"value_id": detail["return_source"]["value_id"], "target": "0x23"}
            )
            assert list(solved["solutions"][0]["inputs"].values()) == ["0x41"]
            assert "import z3" in solved["code"]
            assert solved["c_code"] == detail["return_source"]["code"]
            hits = request(prefix + "/search", {"kind": "constant", "query": "83"})
            assert any(hit["function_address"] == target["address"] for hit in hits["items"])
            raw_hits = request(prefix + "/search", {"kind": "bytes", "query": fixture.read_bytes()[:4].hex()})
            assert raw_hits["items"][0]["offset"] == "0x0"
            writer = next(f for f in functions if f["name"] == "write_result")
            writer_url = prefix + "/functions/" + writer["address"]
            writer_detail = request(writer_url)
            sink = next(
                o for o in writer_detail["operations"] if o.get("callee") and o["callee"]["name"] == "fwrite"
            )
            sliced = request(writer_url + "/slice", {"operation_id": sink["id"], "scope": "callees"})
            assert any(
                o["opcode"] == "INT_XOR" and o["function_name"] == "transform_byte"
                for o in sliced["operations"]
            )
            assert len(sliced["functions"]) == 3
            assert request(selected + "/recover", {})["verification"]["status"] == "proven"
            buffer = next(f for f in functions if f["name"] == "transform_buffer")
            recovered = request(prefix + "/functions/" + buffer["address"] + "/recover-buffer", {})
            assert len(recovered["candidates"]) == 1, recovered
            mapping = recovered["candidates"][0]
            assert mapping["mapping_verification"]["status"] == "proven"
            assert mapping["verification"]["round_trip"]
            assert [s["op"] for s in mapping["operations"]] == ["xor", "add"]
            recipe = {
                "operations": mapping["operations"],
                "data": "0041ff",
                "language": "python",
                "origin": {
                    "kind": "buffer",
                    "binary_sha256": binary["sha256"],
                    "binary_name": "fixture.elf",
                    "function_address": buffer["address"],
                    "function_name": buffer["name"],
                    "operation_id": mapping["id"],
                },
            }
            draft_path = f"/projects/{project['id']}/pipeline-draft"
            draft = request(draft_path)
            payload = json.dumps({"expected_revision": draft["revision"], "pipeline": recipe}).encode()
            put = urllib.request.Request(
                f"http://127.0.0.1:{port}/api{draft_path}",
                data=payload,
                method="PUT",
                headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
            )
            with urllib.request.urlopen(put, timeout=90) as saved:
                assert json.load(saved)["revision"] == 1
            assert request(draft_path)["pipeline"]["origin"]["binary_sha256"] == binary["sha256"]
            assert request(f"/projects/{project['id']}/pipeline-source", recipe)["status"] == "matched"
            emulator = request(selected + "/emulate", {"registers": {"rdi": "0x41"}})
            assert int(emulator["registers"]["rax"], 16) & 255 == 0x23
            symbolic = request(selected + "/symbolic", {"target": 0x64})
            assert symbolic["solutions"] == ["0x0"], symbolic
            # The reader's own changes: assembler, patches, a signature and a type.
            typed = request(prefix + "/code", {"address": target["address"], "text": "xor eax, eax; ret"})
            assert typed["bytes"].replace(" ", "").startswith("31c0c3"), typed
            edit = {"offset": typed["offset"], "bytes": typed["bytes"].replace(" ", "")}
            changed = request(prefix + "/patches", {"edits": [edit]})
            assert changed["items"] and changed["previous"]
            groups = request(selected + "/patched")["groups"]
            assert groups[0]["listing"][0]["text"] == "xor eax, eax"
            request(prefix + "/patches", {"edits": changed["previous"]})
            assert not request(prefix + "/patches")["items"]
            signature = request(prefix + "/pattern", {"address": target["address"]})
            assert signature["matches"] == 1 and signature["length"] >= 10
            types = {"functions": {target["address"]: "unsigned char f(unsigned char packaged_name)"}}
            request(prefix + "/types", types, method="PUT")
            assert "packaged_name" in request(selected)["pseudocode"]
            request(prefix + "/types", {}, method="PUT")
            assert request(selected)["pseudocode"] == detail["pseudocode"]
            tested_engines = ["LIEF", "IDA Pro / Hex-Rays", "Z3", "Unicorn", "angr", "Capstone", "Keystone"]
            if os.name != "nt":
                debug = request(
                    "/debug/sessions", {"binary_id": binary["id"], "environment": "local", "consent": True}
                )
                session = "/debug/sessions/" + debug["id"]
                request(session + "/breakpoints", {"location": "main"})
                request(session + "/action", {"action": "launch", "consent": True})
                for _ in range(50):
                    snapshot = request(session)
                    if snapshot["state"] == "stopped":
                        break
                    time.sleep(0.1)
                assert snapshot["state"] == "stopped", snapshot
                assert snapshot["registers"]
                request(session + "/close", {})
                tested_engines.append("GDB")
            exported = request(f"/projects/{project['id']}/portable")
            assert exported["binaries"][0]["sha256"] == binary["sha256"]
            print(
                json.dumps(
                    {
                        "result": "passed",
                        "functions": len(functions),
                        "workbench": [
                            "AT&T",
                            "Intel LEA",
                            "C99",
                            "value",
                            "solver",
                            "constant",
                            "bytes",
                            "patch",
                            "signature",
                            "types",
                        ],
                        "engines": tested_engines,
                        "runtime": str(runtime),
                    }
                )
            )
        except Exception:
            details = (Path(temporary) / "service.log").read_text(errors="replace")
            print(details.replace(token, "[redacted]")[-2000:])
            raise
        finally:
            if process.poll() is not None:
                raise RuntimeError(
                    f"Packaged service terminated unexpectedly with code {process.returncode}."
                )
            try:
                request("/shutdown", {})
                assert process.wait(timeout=7) == 0
                print("Graceful shutdown with an active WebSocket: passed")
            except Exception:
                process.kill()
                process.wait()
                raise
