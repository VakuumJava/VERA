"""The process that owns one IDA database and answers requests about it, one at a time."""

import os
import traceback
import warnings
from contextlib import suppress
from pathlib import Path

from vera.engines.ida import startup


def _failure(exc):
    return {"ok": False, "error": str(exc)[:2000], "code": type(exc).__name__}


class Worker:
    def __init__(self, connection, digest, current):
        from vera.engines.ida.program import Program

        self.connection, self.digest, self.current = connection, digest, current
        self.program = Program()
        self.summary = self.program.summary()

    def send(self, value):
        self.connection.send({"ok": True, "result": value})

    def serve(self):
        while True:
            request = self.connection.recv()
            command = request.pop("command")
            if command == "close":
                return
            try:
                self.send(self.answer(command, request))
            except Exception as exc:
                self.connection.send(_failure(exc))

    def answer(self, command, request):
        match command:
            case "prepare":
                return self.prepare(**request)
            case "detail":
                return self.detail(**request)
            case "check_types":
                return self.program.types().check(request["types"])
            case "search":
                return self.program.search(**request)
            case "callgraph":
                return self.program.callgraph()
        raise ValueError("Unknown worker command")

    def detail(self, address, types=None):
        ea = int(address, 16)
        return self.program.typed_detail(ea, types) if types else self.program.detail(ea)

    def prepare(self, root, skip=None):
        """Decompile every function and write the results to the shared cache."""
        from vera.analysis.preparation import prepare_functions
        from vera.store.cache import ArtifactCache

        def decompile(address):
            # Shared memory tells the service which function to blame if IDA hangs.
            if self.current is not None:
                self.current.value = address.encode()
            return self.program.detail(int(address, 16))

        def progress(*counts):
            self.send({"preparing": counts})

        cache = ArtifactCache(Path(root))
        return prepare_functions(cache, self.digest, self.summary, decompile, progress, skip)


def run(connection, path, project_dir, install_dir, current=None):
    if os.name == "posix":
        os.setsid()
    warnings.filterwarnings("ignore", category=DeprecationWarning)
    try:
        idapro = startup.load(install_dir)
        target, fresh = startup.prepare_workspace(path, project_dir)
        os.chdir(project_dir)
        if idapro.open_database(target, True) != 0:
            raise RuntimeError("IDA could not open or analyze this binary")
        try:
            worker = Worker(connection, Path(path).name, current)
            worker.send(worker.summary)
            if fresh:
                # The next start then opens the finished analysis in seconds. The
                # summary is already sent, so nobody waits for this write.
                import ida_loader

                ida_loader.save_database(None)
            worker.serve()
        finally:
            idapro.close_database(False)
    except (EOFError, BrokenPipeError):
        pass
    except Exception as exc:
        traceback.print_exc()
        with suppress(EOFError, BrokenPipeError):
            connection.send(_failure(exc))
    finally:
        connection.close()
