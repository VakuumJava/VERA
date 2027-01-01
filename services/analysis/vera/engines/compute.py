"""Analysis that runs outside the API process: one child per task, or a warm calculator."""

import asyncio
import os
import time
from importlib import import_module

from vera.engines.process import attempt, limit_resources, receive, spawn, stop_process, worker

# Task name -> the function that does it. Engines load only in the child that needs them.
TASKS = {
    "assemble": "vera.editing.machine:assemble",
    "bytemap": "vera.analysis.bytemap:byte_map",
    "bytes": "vera.analysis.byte_search:search_bytes",
    "code_options": "vera.editing.machine:options",
    "compare": "vera.analysis.compare:compare",
    "edited_listing": "vera.editing.machine:edited_listing",
    "emulate": "vera.analysis.emulation:emulate",
    "intelligence": "vera.analysis.intelligence:analyze_function",
    "pattern": "vera.editing.pattern:create",
    "pipeline": "vera.analysis.inverter:run_pipeline",
    "pseudocode": "vera.analysis.preparation:search_pseudocode",
    "recover": "vera.analysis.recovery:recover_scalar",
    "recover_buffer": "vera.analysis.buffer_recovery:recover_buffers",
    "reit_data": "vera.reit.origin:from_artifact",
    "slice": "vera.analysis.intelligence:slice_function",
    "slice_callees": "vera.analysis.interprocedural:slice_callees",
    "symbolic": "vera.analysis.symbolic:solve_function",
    "triage": "vera.analysis.triage:triage",
}
# These take the payload as one value. The others take its keys as arguments.
WHOLE_PAYLOAD = {"emulate", "intelligence", "pipeline", "recover", "symbolic"}
MEMORY_GIB = {"emulate": 4, "symbolic": 4}

_slots = asyncio.Semaphore(2)


def run_task(kind, payload):
    if kind not in TASKS:
        raise ValueError("Unknown computation")
    module, name = TASKS[kind].split(":")
    function = getattr(import_module(module), name)
    return function(payload) if kind in WHOLE_PAYLOAD else function(**payload)


def _run_once(connection, kind, payload):
    limit_resources(MEMORY_GIB.get(kind, 1), cpu_seconds=35)
    connection.send(attempt(run_task, kind, payload))
    connection.close()


async def compute(kind, payload):
    async with _slots, worker(_run_once, kind, payload) as (process, connection):
        # On a fresh Windows extraction, loading angr alone can take the whole
        # deadline. The user's own time limit is enforced inside the task.
        deadline = 80 if os.name == "nt" and kind == "symbolic" else 40
        return await receive(connection, process, deadline)


def translate_listing(payload):
    """Translate an assembly listing and, when asked, calculate its result."""
    from vera.analysis.assembly import translate
    from vera.analysis.scalar_solver import solve_value

    result = translate(payload["source"], payload["architecture"])
    request = payload.get("calculation")
    # User-supplied listings with unknown inputs never get default numbers.
    if request is None and payload.get("preview"):
        output = result["output"]["id"]
        fact = result["values"][output]
        if fact["status"] == "constant" or payload["preview"] == "example":
            request = {"value_id": output, "inputs": {name: "0x41" for name in fact["inputs"]}}
    if request:
        result["calculation"] = solve_value(result["operations"], result["parameters"], request)
    return result


def calculate(kind, payload):
    if kind == "assembly":
        return translate_listing(payload)
    if kind == "reit":
        from vera.reit.inverse import analyze

        return analyze(**payload)
    if kind == "value":
        from vera.analysis.scalar_solver import solve_value

        return solve_value(payload["operations"], payload["parameters"], payload["request"], include_c=True)
    raise ValueError("Unsupported interactive calculation")


def _calculator(connection):
    """One request at a time. This process is never given a path or an executable."""
    limit_resources(memory_gib=1, cpu_seconds=35)
    try:
        while True:
            kind, payload = connection.recv()
            connection.send(attempt(calculate, kind, payload))
    except (EOFError, BrokenPipeError):
        pass
    finally:
        connection.close()


class CalculationSession:
    """Keeps the parser and Z3 loaded between edits and drops the process on cancellation.

    The CPU limit of the child adds up over its life, so it is replaced well
    before that limit and a new request never inherits a spent budget.
    """

    REQUESTS = 128
    BUSY_SECONDS = 24
    IDLE_SECONDS = 120

    def __init__(self):
        self.lock = asyncio.Lock()
        self.connection = self.process = None
        self.running_time = 0.0
        self.idle_timer = None
        self.remaining = 0

    def close(self):
        self._stop_idle_timer()
        stop_process(self.process)
        if self.connection:
            self.connection.close()
        self.connection = self.process = None

    def start(self):
        self.close()
        self.process, self.connection = spawn(_calculator)
        self.running_time = 0.0
        self.remaining = self.REQUESTS

    def _stop_idle_timer(self):
        if self.idle_timer:
            self.idle_timer.cancel()
            self.idle_timer = None

    def _usable(self):
        return (
            self.process
            and self.process.is_alive()
            and self.remaining > 0
            and self.running_time < self.BUSY_SECONDS
        )

    async def request(self, kind, payload):
        async with self.lock, _slots:
            self._stop_idle_timer()
            if not self._usable():
                self.start()
            self.remaining -= 1
            started = time.monotonic()
            try:
                await asyncio.to_thread(self.connection.send, (kind, payload))
                return await receive(self.connection, self.process, 40, interval=0.004)
            except ValueError:
                # A complete validation error. The worker can read the next edit.
                raise
            except BaseException:
                self.close()
                raise
            finally:
                self.running_time += time.monotonic() - started
                if self.process:
                    self.idle_timer = asyncio.get_running_loop().call_later(self.IDLE_SECONDS, self.close)
