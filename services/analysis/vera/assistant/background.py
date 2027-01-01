"""Reviews the selected functions of a file without a question. Off until the user turns it on."""

import asyncio
import time
from collections import deque

from vera import jobs, listings, runtime
from vera.analysis.preparation import prepared_report
from vera.assistant import review
from vera.assistant.settings import SETTING, saved_key
from vera.engines.compute import compute
from vera.events import emit

ENGINE_ERRORS = (ValueError, RuntimeError, TimeoutError, KeyError)


async def start_if_enabled(binary_id):
    config = await asyncio.to_thread(runtime.store.setting, SETTING)
    if not (config and config.get("auto_review")):
        return None
    known = await asyncio.to_thread(runtime.store.review, binary_id)
    if known and known.get("status") in {"complete", "running"}:
        return None
    return await jobs.start(binary_id, "review", run, config)


async def start(binary_id):
    config = await asyncio.to_thread(runtime.store.setting, SETTING)
    if not config:
        raise ValueError("Set up the assistant first")
    await asyncio.to_thread(runtime.store.binary, binary_id)
    return await jobs.start(binary_id, "review", run, config)


class Report:
    """The saved state of one review. Every change is written and announced."""

    def __init__(self, job, config):
        self.binary_id = job.binary_id
        self.value = {
            "status": "running",
            "binary_id": job.binary_id,
            "job_id": job.id,
            "model": config.get("model"),
            "started": time.time(),
            "finished": None,
            "progress": {"done": 0, "total": 0},
            "scope": {"selected": 0, "total": 0, "failed": 0, "limit": review.LIMIT},
            "functions": [],
            "overview": None,
            "errors": [],
        }

    async def save(self, **changes):
        self.value.update(changes)
        await asyncio.to_thread(runtime.store.save_review, self.binary_id, self.value)
        await emit({"type": "review", "binary_id": self.binary_id})

    async def finish(self, status, **changes):
        await self.save(status=status, finished=time.time(), **changes)


async def run(job, config):
    report = Report(job, config)
    try:
        await review_binary(job, config, report)
    except asyncio.CancelledError:
        await report.finish("cancelled")
        await job.report(
            "cancelled", "Review cancelled. Finished parts are kept.", details=report.value["progress"]
        )
        raise
    except Exception as exc:
        reason = str(exc)[:1000]
        await report.finish("error", error=reason)
        await job.report("error", reason, details={"done": 0, "total": 0})


async def choose_functions(binary_id):
    """The functions to read and how many the file has, without the ones IDA could not decompile."""
    binary = await asyncio.to_thread(runtime.store.binary, binary_id)
    digest = binary["sha256"]
    summary = await asyncio.to_thread(runtime.store.cached, digest, "functions") or {}
    prepared = await asyncio.to_thread(prepared_report, runtime.store, digest, summary, check_files=False)
    failed = (prepared or {}).get("errors") or {}
    functions = [f for f in summary.get("functions", []) if not f.get("external")]
    usable = [f for f in functions if f["address"] not in failed]
    metadata = binary["metadata"] or {}
    selected = review.select_functions(usable, metadata)
    scope = {
        "selected": len(selected),
        "total": len(functions),
        "failed": len(functions) - len(usable),
        "limit": review.LIMIT,
    }
    return selected, scope, metadata


async def review_binary(job, config, report):
    selected, scope, metadata = await choose_functions(job.binary_id)
    total = len(selected)
    await report.save(scope=scope, progress={"done": 0, "total": total})
    await job.report(
        "running", f"Review selected {total} / {scope['total']} functions", 5, {"done": 0, "total": total}
    )
    key = await asyncio.to_thread(saved_key, config)
    waiting, finished = deque(selected), {}

    async def worker():
        while waiting:
            function = waiting.popleft()
            finished[function["address"]] = await review_one(job.binary_id, config, key, function)
            done = len(finished)
            # Keep the order of the selection, whichever answer comes first.
            rows = [finished[f["address"]] for f in selected if f["address"] in finished]
            await report.save(functions=rows, progress={"done": done, "total": total})
            await job.report(
                "running",
                f"Review {done} / {total} · {function['name']}",
                10 + 80 * done // max(1, total),
                {"done": done, "total": total},
            )

    await asyncio.gather(worker(), worker())

    good = [row for row in finished.values() if "review" in row]
    if good:
        overview, errors = await summarize(config, key, metadata, good), []
    else:
        overview, errors = None, [{"address": None, "detail": "No function produced an answer"}]
    status = "complete" if good else "partial"
    await report.finish(status, overview=overview, errors=errors)
    message = f"Review finished · {len(good)} / {total} functions"
    if len(good) < total:
        message += f" · {total - len(good)} failed"
    await job.report(status, message, 100, {"done": total, "total": total, "findings": len(good)})


async def review_one(binary_id, config, key, function):
    row = {k: function.get(k) for k in ("address", "name", "size")}
    try:
        detail = await listings.function_detail(binary_id, function["address"])
        results, errors = {}, []
        for kind in ("intelligence", "recover"):
            try:
                results[kind] = await compute(kind, detail)
            except ENGINE_ERRORS as exc:
                errors.append(f"{kind}: {str(exc)[:200]}")
        intelligence, recovered = results.get("intelligence"), results.get("recover")
        evidence = review.local_evidence(detail, intelligence, recovered, "; ".join(errors))
        return {
            **row,
            "evidence": {
                **{name: len((intelligence or {}).get(name) or []) for name in review.PROOFS},
                "recover_available": recovered is not None,
                "errors": errors,
            },
            "review": await review.review_function(config, key, detail, evidence),
        }
    except Exception as exc:
        return {**row, "evidence": {}, "error": str(exc)[:500]}


async def summarize(config, key, metadata, good):
    try:
        return await review.review_file(config, key, metadata, good)
    except Exception as exc:
        proven = sum(row["evidence"]["simplifications"] for row in good)
        return {
            "summary": f"Local analysis finished for {len(good)} functions; {proven} Z3-proven rewrites were "
            f"found. The summary is unavailable: {str(exc)[:300]}",
            "themes": [],
            "notable": [],
            "verification": "Local tool counts only; the summary failed",
            "structured": False,
        }
