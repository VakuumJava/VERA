"""From an uploaded file to finished listings: headers, IDA, every function, one index."""

import asyncio
from contextlib import suppress

from vera import jobs, runtime
from vera.analysis.preparation import pending_path, prepared_report, public_report
from vera.assistant import background
from vera.engines.discovery import compatible_ida
from vera.engines.file_info import detect, metadata
from vera.events import emit


async def start_analysis(binary_id):
    return await jobs.start(binary_id, "static", analyze)


async def analyze(job):
    binary_id = job.binary_id
    try:
        await emit({"type": "binary", "binary_id": binary_id})
        path = await asyncio.to_thread(runtime.store.path, binary_id)
        # Equal files share one cache. A duplicate waits here instead of holding
        # an engine slot, so unrelated imports can still make progress.
        async with runtime.pool.import_lock(path.name), runtime.pool.import_slots:
            try:
                await prepare(job, path)
            finally:
                # A killed worker cannot clean up after itself. Finished listings stay.
                with suppress(OSError):
                    part = pending_path(runtime.store, path.name)
                    await asyncio.to_thread(part.unlink, missing_ok=True)
    except asyncio.CancelledError:
        await job.report(
            "cancelled",
            "Analysis cancelled. Completed listings retained for retry.",
            details=job.record.get("details"),
            terminal=("cancelled", None),
        )
        raise
    except Exception as exc:
        record = await asyncio.to_thread(runtime.store.binary, binary_id)
        status = "partial" if record["metadata"] else "error"
        reason = str(exc)[:2000] or type(exc).__name__
        await job.report("error", reason, details=job.record.get("details"), terminal=(status, reason))
    finally:
        await emit({"type": "binary", "binary_id": binary_id})


async def prepare(job, path):
    digest = path.name
    await job.report("running", "Reading headers, sections and strings", 5)
    await asyncio.to_thread(runtime.store.save_job_metadata, job.id, await file_metadata(path))

    await job.report("running", "Checking saved analysis", 15)
    summary = await asyncio.to_thread(runtime.store.cached, digest, "functions")
    saved = await asyncio.to_thread(prepared_report, runtime.store, digest, summary)
    if saved and not saved["failed"]:
        await finish(job, {**public_report(saved), "reused": saved["prepared"]})
    elif await compatible_ida():
        await finish(job, await decompile_all(job, path))
    else:
        reason = "IDA unavailable. Showing available metadata and any saved listings."
        await job.report("partial", reason, 100, terminal=("partial", reason))
        return
    await background.start_if_enabled(job.binary_id)


async def file_metadata(path):
    known = await asyncio.to_thread(runtime.store.cached, path.name, "metadata")
    if known is not None:
        return known
    value = await metadata(path)
    try:
        value["detection"] = await detect(path)
    except (RuntimeError, ValueError, TimeoutError) as exc:
        value["detection"] = {"status": "error", "message": str(exc)}
    await asyncio.to_thread(runtime.store.cache, path.name, "metadata", value)
    return value


async def decompile_all(job, path):
    await job.report("running", "IDA is analyzing the program", 25)

    async def save_summary(summary):
        await asyncio.to_thread(runtime.store.cache, path.name, "functions", summary)

    async def show_progress(done, total, reused, failed, name):
        details = {"done": done, "total": total, "reused": reused, "failed": failed, "current": name}
        message = f"Decompiling {done} / {total}" if done < total else "Saving pseudocode index"
        if name:
            message += f" · {name}"
        await job.report("running", message, 40 + 59 * done // max(1, total), details)

    return await runtime.pool.request_for_path(
        path, "prepare", root=str(runtime.store.root), on_progress=show_progress, on_summary=save_summary
    )


async def finish(job, report):
    total, failed = report["total"], report["failed"]
    message = f"{report['prepared']} / {total} functions decompiled · {report['reused']} cached"
    details = {**report, "done": total}
    if failed:
        message += f" · {failed} failed"
        await job.report("partial", message, 100, details, terminal=("partial", message))
    else:
        await job.report("complete", message, 100, details, terminal=("ready", None))
