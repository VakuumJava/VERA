"""Headers, sections and packer signatures of an imported file. Nothing is executed."""

import asyncio
import json
import os
import shutil
from pathlib import Path

from vera.engines.process import attempt, limit_resources, receive, worker


def _read_metadata(connection, path):
    limit_resources(memory_gib=2, cpu_seconds=30)
    from vera.analysis.binary import inspect_binary

    connection.send(attempt(inspect_binary, path))
    connection.close()


async def metadata(path):
    async with worker(_read_metadata, str(path)) as (process, connection):
        return await receive(connection, process, 45)


def detect_it_easy():
    return os.environ.get("VERA_DIEC") or shutil.which("diec")


async def detect(path: Path):
    executable = detect_it_easy()
    if not executable:
        return {
            "status": "unavailable",
            "engine": "Detect It Easy",
            "matches": [],
            "message": "Install diec for compiler and packer signatures.",
        }
    proc = await asyncio.create_subprocess_exec(
        executable, "-j", str(path), stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
    )
    try:
        stdout, stderr = await asyncio.wait_for(proc.communicate(), 30)
        if proc.returncode:
            raise RuntimeError(stderr.decode(errors="replace")[:1000])
        return {
            "status": "complete",
            "engine": "Detect It Easy",
            "result": json.loads(stdout),
            "message": "Signature matches are evidence, not proof of provenance.",
        }
    except (TimeoutError, asyncio.CancelledError):
        if proc.returncode is None:
            proc.kill()
        await proc.wait()
        raise
