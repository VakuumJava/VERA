"""The long-lived parts of the service. Routes and jobs reach them as ``runtime.store`` and so on."""

from vera.debugger.gdb import DebuggerManager
from vera.engines.pool import EnginePool
from vera.events import emit
from vera.solver.runner import Solver
from vera.store.store import Store

store = Store()
pool = EnginePool(store)
solver = Solver()
debugger = DebuggerManager(store, emit)


async def close():
    await debugger.close()
    await solver.close()
    pool.close()
