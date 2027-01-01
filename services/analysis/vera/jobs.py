"""Background jobs. Each has a database row, an asyncio task and an event for every change."""

import asyncio
from contextlib import suppress

from vera import runtime
from vera.events import emit

tasks: dict[str, asyncio.Task] = {}


class Job:
    """One running job. ``report`` is the only way its state changes."""

    def __init__(self, record):
        self.record = record

    @property
    def id(self):
        return self.record["id"]

    @property
    def binary_id(self):
        return self.record["binary_id"]

    async def report(self, status, message, progress=None, details=None, *, terminal=None):
        """Publish a change. ``terminal`` also sets the final status and error of the file."""
        progress = self.record["progress"] if progress is None else progress
        changed = await asyncio.to_thread(
            runtime.store.update_job, self.id, status, message, progress, details, terminal=terminal
        )
        # A cancelled job keeps its last state even if its worker still answers.
        if changed:
            self.record.update(status=status, message=message, progress=progress, details=details)
            await emit({"type": "job", **self.record})


async def start(binary_id, kind, work, *args):
    """Run ``work(job, *args)`` in the background. None if the same job already runs."""
    record = await asyncio.to_thread(runtime.store.new_job, binary_id, kind)
    if not record:
        return None
    task = asyncio.create_task(work(Job(record), *args))
    tasks[record["id"]] = task
    task.add_done_callback(lambda _: tasks.pop(record["id"], None))
    # Let the task enter its own cancellation handler before its ID is known.
    await asyncio.sleep(0)
    return record


def cancel(job_id):
    task = tasks.get(job_id)
    if not task or task.done():
        return False
    if not task.cancelling():
        task.cancel()
    return True


async def close():
    running = list(tasks.values())
    for task in running:
        task.cancel()
    with suppress(asyncio.CancelledError):
        await asyncio.gather(*running, return_exceptions=True)
