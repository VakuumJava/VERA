"""IDA sessions: one process per file, at most two at a time."""

import asyncio
import multiprocessing as mp
import time
from pathlib import Path
from weakref import WeakValueDictionary

from vera.config import ida_home
from vera.engines.compute import CalculationSession
from vera.engines.ida import worker as ida_worker
from vera.engines.process import EngineReset, receive, stop_process


class IdaSession:
    # Each entry has its own deadline. A large function is allowed to take
    # longer than a single decompilation.
    ENTRY_SECONDS = 180
    MAX_SKIPPED = 6

    def __init__(self, path, root):
        self.path, self.root = path, root
        self.current = None
        self.lock = asyncio.Lock()
        self.process = None
        self.connection = None
        self.summary = None
        self.last_used = time.monotonic()

    async def start(self):
        if self.process and self.process.is_alive() and self.summary:
            return self.summary
        self.close()
        home = ida_home()
        if not home:
            raise RuntimeError(
                "IDA unavailable. Set IDA_INSTALL_DIR to an installed IDA Pro 9.x distribution with idalib."
            )
        Path(self.root).mkdir(parents=True, exist_ok=True)
        ctx = mp.get_context("spawn")
        parent, child = ctx.Pipe()
        self.connection = parent
        self.current = ctx.Array("c", 32, lock=False)
        self.process = ctx.Process(
            target=ida_worker.run,
            args=(child, str(self.path), str(self.root), str(home), self.current),
            daemon=True,
        )
        self.process.start()
        child.close()
        try:
            # The first analysis of a large program can take minutes. The saved
            # database then opens in seconds.
            self.summary = await receive(parent, self.process, 600)
            return self.summary
        except BaseException:
            await asyncio.to_thread(self.close)
            raise

    async def request(self, command=None, *, on_progress=None, on_summary=None, **params):
        async with self.lock:
            self.last_used = time.monotonic()
            try:
                skipped = {}
                while True:
                    summary = await self.start()
                    if on_summary and not skipped:
                        await on_summary(summary)
                    if command is None:
                        return summary
                    extra = {"skip": skipped} if skipped else {}
                    self.connection.send({"command": command, **params, **extra})
                    try:
                        return await self.reply(command, on_progress)
                    except TimeoutError:
                        # Finished entries are already saved. Restart without the
                        # one that never returned and keep going.
                        entry = self.current.value.decode()
                        if command != "prepare" or not entry or entry in skipped:
                            raise
                        if len(skipped) >= self.MAX_SKIPPED:
                            raise
                        skipped[entry] = f"No result after {self.ENTRY_SECONDS} s. Retry this function alone."
                        await asyncio.to_thread(self.close)
            except BaseException as exc:
                # Never reuse a pipe that may still contain progress or a reply.
                if command == "prepare" or isinstance(
                    exc, (TimeoutError, asyncio.CancelledError, OSError, EngineReset)
                ):
                    await asyncio.to_thread(self.close)
                raise

    async def reply(self, command, on_progress):
        while True:
            value = await receive(self.connection, self.process, self.ENTRY_SECONDS)
            if command != "prepare" or "preparing" not in value:
                return value
            if on_progress:
                await on_progress(*value["preparing"])

    def close(self):
        stop_process(self.process)
        if self.connection:
            self.connection.close()
        self.process, self.connection, self.summary = None, None, None


class EnginePool:
    def __init__(self, store):
        self.store = store
        self.sessions = {}
        self.calculations = CalculationSession()
        # A project with many files waits here instead of evicting a busy worker.
        self.import_slots = asyncio.Semaphore(2)
        self.import_locks = WeakValueDictionary()
        self.worker_slots = asyncio.Semaphore(2)
        self.selection = asyncio.Lock()

    def import_lock(self, digest):
        return self.import_locks.setdefault(digest, asyncio.Lock())

    async def request(self, binary_id, command, **params):
        path = await asyncio.to_thread(self.store.path, binary_id)
        return await self.request_for_path(path, command, **params)

    async def request_for_path(self, path, command, **params):
        # An import holds its slot through the summary and the last listing.
        # Other requests can queue without evicting a busy worker or blocking HTTP.
        async with self.worker_slots:
            async with self.selection:
                digest = path.name
                if digest not in self.sessions:
                    if len(self.sessions) >= 2:
                        idle = (key for key, s in self.sessions.items() if not s.lock.locked())
                        key = min(idle, key=lambda k: self.sessions[k].last_used)
                        await asyncio.to_thread(self.sessions.pop(key).close)
                    self.sessions[digest] = IdaSession(path, self.store.root / "ida" / digest)
                session = self.sessions[digest]
            return await session.request(command, **params)

    def close(self):
        for session in self.sessions.values():
            session.close()
        self.sessions.clear()
        self.calculations.close()
        self.import_slots = asyncio.Semaphore(2)
        self.worker_slots = asyncio.Semaphore(2)
        self.selection = asyncio.Lock()
