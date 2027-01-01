"""Local, streaming execution of manually submitted source text."""

from __future__ import annotations

import asyncio
import codecs
from contextlib import suppress
from dataclasses import dataclass
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import time

from vera.solver import sandbox as box

TEXT_LIMIT = 128 * 1024
OUTPUT_LIMIT = 64 * 1024
PROBES = {
    "python": (
        "import sys, z3, vera, Crypto\n"
        "from Crypto.Cipher import AES\n"
        "assert vera.rol(21, 1) == 42 and AES.block_size == 16\n"
        "print('VERA', sys.version.split()[0], '· Z3', z3.get_version_string(), '· PyCryptodome', Crypto.__version__)"
    ),
    "javascript": "if (require('./vera').rol8(21,1) === 42) console.log('VERA Node', process.version)",
    "c": '#include <stdio.h>\n#include "vera.h"\nint main(void){if (rol8(21,1)==42) puts("VERA GCC " __VERSION__);}',
    "cpp": '#include <iostream>\n#include "vera.h"\nint main(){if (rol8(21,1)==42) std::cout << "VERA G++ " << __VERSION__;}',
    "rust": 'mod vera; fn main() { assert_eq!(42, vera::rol8(21,1)); println!("VERA Rust 2021"); }',
    "lua": 'assert(require("vera").rol8(21,1) == 42); print("VERA " .. _VERSION)',
    "java": (
        "import java.util.HexFormat;\nclass Main {public static void main(String[] args) {"
        'if (HexFormat.fromHexDigits("2a")==42) System.out.println("VERA JDK " + Runtime.version().feature());}}'
    ),
}


@dataclass
class Budget:
    remaining: int = OUTPUT_LIMIT
    exceeded: bool = False


async def stage(language, directory, build, stdin, budget, emit):
    args, policy = await asyncio.to_thread(box.prepare, language, directory, build)
    limit = box.BUILD_SECONDS if build else box.RUN_SECONDS
    process = None
    with policy:
        child = asyncio.create_task(
            asyncio.create_subprocess_exec(
                *args,
                pass_fds=(policy.fileno(),),
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                cwd="/",
                env={"PATH": "/usr/bin"},
                start_new_session=True,
            )
        )
        try:
            process = await asyncio.shield(child)
        except asyncio.CancelledError:
            # If the user stopped exactly during spawn, still reap the new PID.
            process = await child
            if process.returncode is None:
                with suppress(ProcessLookupError):
                    process.kill()
            await process.communicate()
            raise

    def stop():
        if process.returncode is None:
            try:
                process.kill()  # bwrap --die-with-parent tears down the private PID namespace.
            except ProcessLookupError:
                pass

    async def drain(stream, name):
        decoder = codecs.getincrementaldecoder("utf8")(errors="replace")
        while chunk := await stream.read(8192):
            part = chunk[: budget.remaining]
            budget.remaining -= len(part)
            if len(chunk) > len(part):
                budget.exceeded = True
                stop()
            if part and (text := decoder.decode(part)):
                emit({"type": "output", "channel": name, "text": text})
        if tail := decoder.decode(b"", final=True):
            emit({"type": "output", "channel": name, "text": tail})

    async def feed():
        try:
            process.stdin.write(stdin)
            await process.stdin.drain()
        except (BrokenPipeError, ConnectionResetError):
            pass
        finally:
            process.stdin.close()

    channels = asyncio.gather(
        feed(), drain(process.stdout, "stdout"), drain(process.stderr, "stderr"), process.wait()
    )
    try:
        await asyncio.wait_for(asyncio.shield(channels), limit)
    except asyncio.TimeoutError:
        return "timeout", None, f"Stopped after {limit} seconds."
    finally:
        stop()
        await channels
    if budget.exceeded:
        return "output_limit", None, f"Stopped at {OUTPUT_LIMIT // 1024} KiB of combined output."
    if process.returncode:
        return (
            "error",
            process.returncode,
            "Compilation failed." if build else "Program exited with an error.",
        )
    return "ok", 0, ""


def write_source(directory, language, source):
    (directory / box.FILENAMES[language]).write_bytes(source)
    if language in box.NATIVE:
        (directory / "solver").touch(mode=0o700)


async def execute(language, source, stdin, emit):
    if language not in box.FILENAMES:
        raise ValueError("Unsupported language.")
    box.system_check()
    source, stdin = source.encode("utf-8"), stdin.encode("utf-8")
    if len(source) > TEXT_LIMIT or len(stdin) > TEXT_LIMIT:
        raise ValueError("Source and stdin may each contain up to 128 KiB of UTF-8.")
    if not source.strip() or b"\0" in source:
        raise ValueError("Enter a non-empty text program without NUL bytes.")
    budget = Budget()
    with TemporaryDirectory(prefix="vera-source-") as location:
        directory = Path(location)
        await asyncio.to_thread(write_source, directory, language, source)
        for build in [True, False] if language in box.NATIVE else [False]:
            phase = "compile" if build else "run"
            emit({"type": "stage", "phase": phase})
            result, code, message = await stage(
                language, directory, build, b"" if build else stdin, budget, emit
            )
            if result != "ok":
                break
    return {"status": result, "phase": phase, "exit_code": code, "message": message}


def limits():
    return {
        "run_seconds": box.RUN_SECONDS,
        "compile_seconds": box.BUILD_SECONDS,
        "output_bytes": OUTPUT_LIMIT,
        "input_bytes": TEXT_LIMIT,
    }


def unavailable(error):
    message = str(error)
    if "bwrap:" in message and ("namespace" in message or "permitted" in message):
        return "Bubblewrap could not start a private namespace. Check user namespace support on this host."
    return message.strip()[:380] or "Runtime check failed."


async def probe(language):
    stdout, stderr = [], []

    def capture(item):
        if item["type"] == "output":
            (stdout if item["channel"] == "stdout" else stderr).append(item["text"])

    try:
        result = await execute(language, PROBES[language], "", capture)
        reply = "".join(stdout).strip()
        if result["status"] == "ok" and reply.startswith("VERA "):
            return {"language": language, "ready": True, "version": reply[5:], "reason": None}
        reason = unavailable("".join(stderr) or reply or result["message"])
    except (OSError, RuntimeError, ValueError) as exc:
        reason = unavailable(exc)
    except Exception as exc:
        # A broken host tool must not prevent checking unrelated compilers.
        reason = f"Runtime check failed ({type(exc).__name__})."
    return {"language": language, "ready": False, "version": None, "reason": reason}


class Run:
    def __init__(self):
        self.wake = asyncio.Event()
        self.events = []
        self.task = None
        self.cancelled = False
        self.phase = None
        self.start = time.monotonic()

    def emit(self, item):
        if item["type"] == "stage":
            self.phase = item["phase"]
        self.events.append(item)
        self.wake.set()

    def stop(self):
        if self.task and not self.task.done() and not self.cancelled:
            self.cancelled = True
            self.task.cancel()

    def done(self, task):
        try:
            result = task.result()
        except asyncio.CancelledError:
            result = {"status": "stopped", "message": "Stopped by user."}
        except (OSError, box.Unavailable, ValueError) as exc:
            result = {"status": "unavailable", "message": unavailable(exc)}
        except Exception:
            result = {"status": "error", "message": "Local runner failed. Check the runtime and retry."}
        self.emit(
            {
                "type": "done",
                "phase": self.phase,
                "exit_code": None,
                "elapsed_ms": round((time.monotonic() - self.start) * 1000),
                **result,
            }
        )

    async def stream(self):
        try:
            while True:
                await self.wake.wait()
                self.wake.clear()
                current, self.events = self.events, []
                yield "".join(json.dumps(item) + "\n" for item in current).encode()
                if current[-1]["type"] == "done":
                    return
                # Batch short writes. Pipe drains and limit enforcement stay independent of HTTP.
                await asyncio.sleep(0.015)
        finally:
            self.stop()


class Solver:
    def __init__(self):
        self.active: dict[str, Run] = {}
        self.checked_at = {}
        self.runtimes = {}
        self.check_locks = {name: asyncio.Lock() for name in PROBES}
        self.probe_slots = asyncio.Semaphore(2)

    def start(self, request):
        if request.id in self.active or len(self.active) >= 2:
            return None
        job = self.active[request.id] = Run()
        job.task = asyncio.create_task(execute(request.language, request.source, request.stdin, job.emit))
        job.task.add_done_callback(job.done)
        job.task.add_done_callback(lambda _: self.active.pop(request.id, None))
        return job

    def stop(self, job_id):
        if job := self.active.get(job_id):
            job.stop()
            return True
        return False

    async def close(self):
        jobs = list(self.active.values())
        for job in jobs:
            job.stop()
        await asyncio.gather(*(job.task for job in jobs), return_exceptions=True)

    async def catalog(self, refresh=False, language=None):
        """Check just the active editor language, or all for an explicit recheck."""
        started = time.monotonic()

        async def check(name):
            async with self.check_locks[name]:
                stamp = self.checked_at.get(name)
                if stamp is None or started - stamp > 120 or (refresh and started > stamp):
                    async with self.probe_slots:
                        self.runtimes[name] = await probe(name)
                        self.checked_at[name] = time.monotonic()

        if language is not None:
            if language not in PROBES:
                raise ValueError("Unsupported language.")
            await check(language)
        else:
            await asyncio.gather(*(check(name) for name in PROBES))
        recent = [
            self.runtimes[name]
            for name in PROBES
            if name in self.runtimes and started - self.checked_at[name] <= 120
        ]
        return {"limits": limits(), "runtimes": recent}
