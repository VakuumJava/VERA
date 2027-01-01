"""Asynchronous GDB/MI adapter. Loading a file does not run the inferior."""

import asyncio
import contextlib
import json
import os
import re
import shutil
import signal
import sys
import time
import uuid
from collections import deque
from pathlib import Path

from pygdbmi.gdbmiparser import parse_response


def quote(value):
    return json.dumps(str(value), ensure_ascii=False)


class GdbSession:
    def __init__(self, binary_id, path, directory, emit):
        self.id = uuid.uuid4().hex
        self.binary_id, self.path, self.directory = binary_id, Path(path), Path(directory)
        self.emit = emit
        self.process = None
        self.reader = None
        self.pending = {}
        self.counter = 0
        self.state = "created"
        self.frame = None
        self.pid = None
        self.attached = False
        self.stopped = asyncio.Event()
        self.lock = asyncio.Lock()
        self.output = deque(maxlen=300)
        self.trace = None
        self.trace_count = 0
        self.register_names = []
        self.previous_registers = {}
        self.last_used = time.monotonic()

    async def event(self, kind, payload):
        await self.emit(
            {
                "type": "debug",
                "session_id": self.id,
                "binary_id": self.binary_id,
                "kind": kind,
                "payload": payload,
            }
        )

    async def start(self):
        executable = shutil.which("gdb")
        if not executable:
            raise RuntimeError("GDB is unavailable. Install gdb for this environment.")
        self.directory.mkdir(parents=True, exist_ok=True)
        environment = os.environ.copy()
        for key in ("VERA_TOKEN", "PYTHONPATH", "PYTHONHOME"):
            environment.pop(key, None)
        if getattr(sys, "frozen", False):
            original = environment.pop("LD_LIBRARY_PATH_ORIG", None)
            if original:
                environment["LD_LIBRARY_PATH"] = original
            else:
                environment.pop("LD_LIBRARY_PATH", None)
        self.process = await asyncio.create_subprocess_exec(
            executable,
            "--quiet",
            "--nx",
            "--nh",
            "--interpreter=mi2",
            "-iex",
            "set auto-load off",
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
            cwd=self.directory,
            env=environment,
            start_new_session=os.name == "posix",
            limit=2**20,
        )
        self.reader = asyncio.create_task(self.read())
        try:
            await self.command("-gdb-set pagination off")
            await self.command("-gdb-set confirm off")
            await self.command("-gdb-set startup-with-shell off")
            await self.command("-gdb-set mi-async on")
            await self.command(f"-file-exec-and-symbols {quote(self.path)}")
            self.register_names = (await self.command("-data-list-register-names")).get("register-names", [])
            self.state = "loaded"
            await self.event("state", {"state": self.state})
        except BaseException:
            await self.close()
            raise
        return self.info()

    def info(self):
        return {
            "id": self.id,
            "binary_id": self.binary_id,
            "engine": "gdb",
            "state": self.state,
            "frame": self.frame,
            "pid": str(self.pid) if self.pid else None,
            "attached": self.attached,
            "environment": "local host",
            "trace_count": self.trace_count,
            "tracing": bool(self.trace and not self.trace.done()),
        }

    async def read(self):
        try:
            while line := await self.process.stdout.readline():
                text = line.decode(errors="replace").rstrip()
                if not text or text == "(gdb)":
                    continue
                try:
                    record = parse_response(text)
                except Exception:
                    record = {"type": "output", "payload": text}
                token = record.get("token")
                if record.get("type") == "result" and token in self.pending:
                    future = self.pending.pop(token)
                    if not future.done():
                        if record.get("message") == "error":
                            future.set_exception(
                                RuntimeError(
                                    str(record.get("payload", {}).get("msg", "GDB rejected the command"))
                                )
                            )
                        else:
                            future.set_result(record.get("payload") or {})
                if record.get("type") == "notify":
                    message, payload = record.get("message"), record.get("payload") or {}
                    if message == "running":
                        self.state = "running"
                        self.stopped.clear()
                    elif message == "stopped":
                        self.state = (
                            "exited" if str(payload.get("reason", "")).startswith("exited") else "stopped"
                        )
                        self.frame = payload.get("frame")
                        self.stopped.set()
                    elif message == "thread-group-started":
                        self.pid = int(payload["pid"])
                    elif message == "thread-group-exited":
                        self.state = "exited"
                        self.stopped.set()
                    await self.event(message, payload)
                elif record.get("type") in {"console", "target", "log", "output"}:
                    self.output.append(str(record.get("payload", ""))[:8192])
                    await self.event("output", {"text": str(record.get("payload", ""))[:8192]})
        finally:
            self.state = "closed"
            self.stopped.set()
            for future in self.pending.values():
                if not future.done():
                    future.set_exception(RuntimeError("GDB process ended"))
            self.pending.clear()

    async def command(self, command, timeout=10):
        if not self.process or self.process.returncode is not None:
            raise RuntimeError("Debugger is closed")
        if "\n" in command or "\r" in command:
            raise ValueError("A debugger command must be one MI record")
        self.last_used = time.monotonic()
        self.counter += 1
        token = self.counter
        future = asyncio.get_running_loop().create_future()
        self.pending[token] = future
        self.process.stdin.write(f"{token}{command}\n".encode())
        await self.process.stdin.drain()
        try:
            return await asyncio.wait_for(future, timeout)
        finally:
            self.pending.pop(token, None)

    async def breakpoint(self, location, condition="", hardware=False):
        if not re.fullmatch(r"(?:\*?0x[0-9a-fA-F]{1,16}|[A-Za-z_$][A-Za-z0-9_:$.-]{0,160})", location):
            raise ValueError("Use a function name or *0xADDRESS for a breakpoint")
        if location.startswith("0x"):
            location = "*" + location
        options = ("-h " if hardware else "") + (f"-c {quote(condition)} " if condition else "")
        result = await self.command(f"-break-insert {options}{quote(location)}")
        await self.event("breakpoint", result)
        return result

    async def action(self, action, arguments=None, pid=None):
        async with self.lock:
            if action == "launch":
                if self.state not in {"loaded", "exited"}:
                    raise ValueError("Launch requires a loaded or exited inferior")
                await self.command("-exec-arguments " + " ".join(quote(x) for x in arguments or []))
                self.stopped.clear()
                self.state = "running"
                try:
                    await self.command("-exec-run")
                except Exception:
                    self.state = "loaded"
                    raise
            elif action == "attach":
                if self.state != "loaded" or not pid or pid <= 1:
                    raise ValueError("Attach requires a selected process PID and a fresh session")
                self.attached = True
                await self.command(f"-target-attach {pid}")
            elif action == "pause":
                if self.state == "running":
                    await self.command("-exec-interrupt --all")
            elif action in {
                "continue",
                "step_into",
                "step_over",
                "step_out",
                "step_instruction",
                "next_instruction",
            }:
                if self.state != "stopped":
                    raise ValueError("Pause the inferior before stepping or continuing")
                commands = {
                    "continue": "-exec-continue",
                    "step_into": "-exec-step",
                    "step_over": "-exec-next",
                    "step_out": "-exec-finish",
                    "step_instruction": "-exec-step-instruction",
                    "next_instruction": "-exec-next-instruction",
                }
                self.stopped.clear()
                self.state = "running"
                try:
                    await self.command(commands[action])
                except Exception:
                    self.state = "stopped"
                    raise
            elif action == "detach":
                await self.command("-target-detach")
                self.state = "loaded"
                self.attached = False
                self.pid = None
            else:
                raise ValueError("Unsupported debugger action")
        return self.info()

    async def snapshot(self):
        result = {
            **self.info(),
            "registers": [],
            "stack": [],
            "threads": [],
            "breakpoints": [],
            "modules": [],
            "memory_map": [],
            "output": list(self.output),
        }
        async with self.lock:
            breaks = await self.command("-break-list")
            result["breakpoints"] = breaks.get("BreakpointTable", {}).get("body", [])
            if self.state != "stopped":
                return result
            registers = (await self.command("-data-list-register-values x")).get("register-values", [])
            for register in registers:
                index = int(register["number"])
                name = self.register_names[index] if index < len(self.register_names) else str(index)
                if name:
                    value = register["value"]
                    result["registers"].append(
                        {
                            "name": name,
                            "value": value,
                            "changed": name in self.previous_registers
                            and self.previous_registers[name] != value,
                        }
                    )
                    self.previous_registers[name] = value
            result["stack"] = (await self.command("-stack-list-frames 0 64")).get("stack", [])
            result["threads"] = (await self.command("-thread-info")).get("threads", [])
            result["modules"] = (await self.command("-file-list-shared-libraries")).get(
                "shared-libraries", []
            )
            if self.pid and os.name == "posix":
                try:
                    result["memory_map"] = Path(f"/proc/{self.pid}/maps").read_text().splitlines()[:1000]
                except OSError:
                    pass
        return result

    async def memory(self, address, length):
        if self.state != "stopped":
            raise ValueError("Pause the inferior to read memory")
        if not re.fullmatch(r"0x[0-9a-fA-F]{1,16}", address) or not 1 <= length <= 65536:
            raise ValueError("Invalid memory range")
        return await self.command(f"-data-read-memory-bytes {address} {length}")

    async def trace_steps(self, limit):
        if self.state != "stopped":
            raise ValueError("Pause the inferior before tracing")
        if self.trace and not self.trace.done():
            raise ValueError("A trace is already active")

        async def run():
            try:
                for _ in range(limit):
                    if self.state != "stopped":
                        break
                    await self.action("step_instruction")
                    await asyncio.wait_for(self.stopped.wait(), 5)
                    self.trace_count += 1
                    await self.event("trace", {"sequence": self.trace_count, "frame": self.frame})
                    if self.state != "stopped":
                        break
            except (TimeoutError, RuntimeError, asyncio.CancelledError):
                if self.state == "running":
                    with contextlib.suppress(Exception):
                        await self.action("pause")
            finally:
                await self.event("trace-finished", {"count": self.trace_count})

        self.trace = asyncio.create_task(run())
        return self.info()

    async def close(self):
        if self.trace and not self.trace.done():
            self.trace.cancel()
            await asyncio.gather(self.trace, return_exceptions=True)
        if self.process and self.process.returncode is None:
            if self.attached:
                with contextlib.suppress(Exception):
                    await self.command("-target-detach", timeout=2)
            with contextlib.suppress(Exception):
                await self.command("-gdb-exit", timeout=2)
            try:
                await asyncio.wait_for(self.process.wait(), 3)
            except TimeoutError:
                with contextlib.suppress(ProcessLookupError):
                    if os.name == "posix":
                        os.killpg(self.process.pid, signal.SIGKILL)
                    else:
                        self.process.kill()
                await self.process.wait()
        if self.reader:
            self.reader.cancel()
            await asyncio.gather(self.reader, return_exceptions=True)
        self.state = "closed"


class DebuggerManager:
    def __init__(self, store, emit):
        self.store, self.emit, self.sessions = store, emit, {}

    async def create(self, binary_id):
        active = [s for s in self.sessions.values() if s.state != "closed"]
        if len(active) >= 2:
            raise ValueError("Close an existing debug session; maximum two active sessions")
        self.store.binary(binary_id)
        directory = self.store.root / "debug-sessions" / uuid.uuid4().hex
        directory.mkdir(parents=True, exist_ok=True)
        executable = directory / ("program.exe" if os.name == "nt" else "program")
        # Debug an explicitly authorized session copy; immutable artifacts stay non-executable.
        await asyncio.to_thread(shutil.copyfile, self.store.path(binary_id), executable)
        executable.chmod(0o700)
        session = GdbSession(
            binary_id,
            executable,
            directory,
            self.record,
        )
        self.sessions[session.id] = session
        try:
            return await session.start()
        except BaseException:
            self.sessions.pop(session.id, None)
            raise

    def get(self, session_id):
        if session_id not in self.sessions:
            raise KeyError("Debug session not found")
        return self.sessions[session_id]

    async def record(self, event):
        self.store.debug_event(event["session_id"], event["kind"], event["payload"])
        await self.emit(event)

    async def close(self):
        await asyncio.gather(*(s.close() for s in self.sessions.values()), return_exceptions=True)
        self.sessions.clear()
