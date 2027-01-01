"""Messages for every open window: job progress, changed files, debugger stops."""

import asyncio

subscribers: set[asyncio.Queue] = set()


async def emit(event):
    for queue in tuple(subscribers):
        # A window that stopped reading loses its oldest messages, never the newest.
        if queue.full():
            queue.get_nowait()
        queue.put_nowait(event)
