import asyncio
import shutil
import pytest
from vera.debugger.gdb import DebuggerManager
from vera.store.store import Store


@pytest.mark.skipif(not shutil.which("gdb"), reason="GDB is not installed")
def test_real_gdb_breakpoint_registers_stack_memory_step(fixtures, tmp_path):
    async def run():
        events = []

        async def emit(event):
            events.append(event)

        store = Store(tmp_path)
        project = store.create_project("Debugger integration")
        binary = store.import_binary(project["id"], "fixture.elf", fixtures["O0"].read_bytes())
        original = store.path(binary["id"])
        original.chmod(0o600)
        manager = DebuggerManager(store, emit)
        result = await manager.create(binary["id"])
        session = manager.get(result["id"])
        try:
            assert result["state"] == "loaded"
            assert session.pid is None, "Loading a binary must not execute it"
            await session.breakpoint("main")
            await session.action("launch", ["test-input"])
            await asyncio.wait_for(session.stopped.wait(), 10)
            snapshot = await session.snapshot()
            assert snapshot["state"] == "stopped"
            assert any(r["name"] == "rip" for r in snapshot["registers"])
            assert snapshot["stack"]
            pc = next(r["value"] for r in snapshot["registers"] if r["name"] == "rip")
            memory = await session.memory(pc, 16)
            assert len(memory["memory"][0]["contents"]) == 32
            await session.action("step_instruction")
            await asyncio.wait_for(session.stopped.wait(), 10)
            assert session.state == "stopped"
            assert any(e["kind"] == "stopped" for e in events)
            assert original.stat().st_mode & 0o777 == 0o600
            assert original.read_bytes() == fixtures["O0"].read_bytes()
        finally:
            await session.close()
        assert session.process.returncode is not None

    asyncio.run(run())
