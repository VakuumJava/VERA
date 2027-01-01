import asyncio

import pytest

from vera.engines import compute
from vera.engines.compute import CalculationSession
from vera.store.store import Store


def test_calculator_isolation_and_recovery():
    async def scenario():
        worker = CalculationSession()
        source = {"source": "mov eax, edi\nadd eax, 7\nret", "architecture": "intel"}
        try:
            first = await worker.request("assembly", {**source, "preview": "example"})
            child = worker.process
            assert first["calculation"]["solutions"][0]["value"] == "0x48"
            with pytest.raises(ValueError):
                await worker.request("assembly", {**source, "source": "bad-op"})
            second = await worker.request("assembly", source)
            assert child is worker.process
            assert "calculation" not in second
            child.kill()
            child.join(3)
            await worker.request("assembly", source)
            assert worker.process is not child
            child = worker.process
        finally:
            worker.close()
        assert not child.is_alive()
        assert worker.idle_timer is None

    asyncio.run(scenario())


def test_calculator_cancellation_discards_channel(monkeypatch):
    async def scenario():
        original = compute.receive
        pending = asyncio.Event()

        async def block(*args, **kwargs):
            pending.set()
            await asyncio.Event().wait()

        worker = CalculationSession()
        source = {"source": "mov eax, 7", "architecture": "auto"}
        try:
            monkeypatch.setattr(compute, "receive", block)
            active = asyncio.create_task(worker.request("assembly", source))
            await asyncio.wait_for(pending.wait(), 10)
            first = worker.process
            active.cancel()
            with pytest.raises(asyncio.CancelledError):
                await active
            assert not first.is_alive() and worker.connection is None
            monkeypatch.setattr(compute, "receive", original)
            fresh = await worker.request("assembly", {**source, "source": "mov eax, 42"})
            assert fresh["values"][fresh["output"]["id"]]["value"] == "0x2a"
        finally:
            worker.close()

    asyncio.run(scenario())


def test_compact_project_omits_string_tables_without_altering_full_project(tmp_path):
    store = Store(tmp_path)
    pid = store.create_project("Local")["id"]
    example = store.import_binary(pid, "example", b"example")
    assert store.project(pid, compact=True)["binaries"][0]["metadata"] is None
    meta = {"format": "ELF", "strings": [{"value": "A" * 1024}]}
    store.update_binary(example["id"], "ready", meta)
    assert store.project(pid, compact=True)["binaries"][0]["metadata"] == {"format": "ELF"}
    store.save_layout(pid, {"global": {}})
    assert store.project(pid)["binaries"][0]["metadata"] == meta
    with pytest.raises(KeyError):
        store.save_layout("missing", {})
