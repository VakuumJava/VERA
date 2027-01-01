"""Child processes with a memory limit, a CPU limit and a deadline."""

import asyncio
import multiprocessing as mp
import os
import signal
import subprocess
import time
from contextlib import asynccontextmanager

GIB = 1024**3


class EngineReset(RuntimeError):
    """The worker asked to be replaced before it serves another request."""


def limit_resources(memory_gib, cpu_seconds):
    """Cap this process and make it a group leader, so its children stop with it."""
    if os.name != "posix":
        return
    os.setsid()
    import resource

    resource.setrlimit(resource.RLIMIT_AS, (memory_gib * GIB,) * 2)
    resource.setrlimit(resource.RLIMIT_CPU, (cpu_seconds,) * 2)


def attempt(function, *args, **kwargs):
    """The reply a worker sends: a result, or an error the parent can raise again."""
    try:
        return {"ok": True, "result": function(*args, **kwargs)}
    except Exception as exc:
        return {"ok": False, "error": str(exc), "code": type(exc).__name__}


def spawn(target, *args):
    """Start a clean child and return it with the parent's end of the pipe."""
    context = mp.get_context("spawn")
    parent, child = context.Pipe()
    process = context.Process(target=target, args=(child, *args), daemon=True)
    process.start()
    child.close()
    return process, parent


@asynccontextmanager
async def worker(target, *args):
    process, connection = spawn(target, *args)
    try:
        yield process, connection
    finally:
        await asyncio.to_thread(stop_process, process)
        connection.close()


def stop_process(process):
    if process is None:
        return
    if process.is_alive():
        try:
            if os.name == "posix" and os.getpgid(process.pid) == process.pid:
                os.killpg(process.pid, signal.SIGKILL)
            elif os.name == "nt":
                subprocess.run(
                    ["taskkill", "/PID", str(process.pid), "/T", "/F"],
                    timeout=5,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    check=False,
                )
                if process.is_alive():
                    process.kill()
            else:
                process.kill()
        except ProcessLookupError:
            pass
    process.join(timeout=2)


async def receive(connection, process, timeout, interval=0.02):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if connection.poll():
            try:
                result = await asyncio.to_thread(connection.recv)
            except EOFError as exc:
                raise RuntimeError("Analysis worker exited without a result") from exc
            if not result["ok"]:
                if result.get("code") in {"ValueError", "ValidationError"}:
                    raise ValueError(result["error"])
                if result.get("code") == "DatabaseDirty":
                    raise EngineReset(result["error"])
                raise RuntimeError(result["error"])
            return result["result"]
        if not process.is_alive():
            raise RuntimeError(f"Analysis worker exited (code {process.exitcode})")
        await asyncio.sleep(interval)
    raise TimeoutError(f"Analysis exceeded the {timeout}s budget")
