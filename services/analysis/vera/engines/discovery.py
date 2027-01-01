"""Which engines this machine has, their versions and how to install the missing ones."""

import asyncio
import importlib.metadata
import shutil

from vera.config import ida_home
from vera.engines.file_info import detect_it_easy
from vera.engines.process import attempt, limit_resources, receive, worker

# id, name, Python package, capabilities, what to do when it is missing
PACKAGES = [
    ("z3", "Z3", "z3-solver", ["bitvector verification", "integer expressions"], "uv sync"),
    (
        "unicorn",
        "Unicorn",
        "unicorn",
        ["bounded x86 function emulation", "registers", "instruction trace"],
        "Rebuild the analysis runtime with Unicorn 2.1.4",
    ),
    (
        "angr",
        "angr / Claripy",
        "angr",
        ["bounded scalar return constraints"],
        "Rebuild with the pinned angr / Claripy environment",
    ),
    (
        "capstone",
        "Capstone",
        "capstone",
        ["patched code", "byte signatures", "emulation instruction safety checks"],
        "Rebuild the analysis runtime",
    ),
    (
        "keystone",
        "Keystone",
        "keystone-engine",
        ["typed instructions for x86, x86-64 and AArch64"],
        "Rebuild the analysis runtime with keystone-engine 0.9.2",
    ),
]


def package_version(package):
    try:
        return importlib.metadata.version(package)
    except importlib.metadata.PackageNotFoundError:
        return None


def _library_version(install_dir):
    from vera.engines.ida import startup

    value = startup.load(install_dir).get_library_version()
    return ".".join(str(part) for part in value) if value else None


def _probe_ida(connection, install_dir):
    limit_resources(memory_gib=2, cpu_seconds=25)
    connection.send(attempt(_library_version, install_dir))
    connection.close()


def supported_ida_version(version):
    """The version itself when VERA can use it: 9.5 or a later 9.x."""
    if not version:
        return None
    try:
        major, minor = (int(part) for part in version.split(".")[:2])
    except ValueError:
        return None
    return version if major == 9 and minor >= 5 else None


async def compatible_ida():
    home = ida_home()
    if not home:
        return None
    try:
        async with worker(_probe_ida, str(home)) as (process, connection):
            return supported_ida_version(await receive(connection, process, 30))
    except (RuntimeError, TimeoutError):
        return None


async def command_version(*command):
    """The first line a tool prints about itself, or None if it is absent or stuck."""
    if not command[0] or not shutil.which(command[0]):
        return None
    try:
        process = await asyncio.create_subprocess_exec(
            *command, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT
        )
    except OSError:
        return None
    try:
        output, _ = await asyncio.wait_for(process.communicate(), 5)
    except TimeoutError:
        process.kill()
        await process.wait()
        return None
    lines = output.decode(errors="replace").strip().splitlines()
    return lines[0][:160] if process.returncode == 0 and lines else None


def engine(id, name, version, capabilities, install):
    return {
        "id": id,
        "name": name,
        "version": version,
        "status": "available" if version else "unavailable",
        "capabilities": capabilities if version else [],
        "install": install,
    }


def planned(id, name, note):
    return {**engine(id, name, None, [], note), "status": "planned"}


async def discover():
    ida, gdb, die = await asyncio.gather(
        compatible_ida(), command_version("gdb", "--version"), command_version(detect_it_easy(), "--version")
    )
    return [
        engine(
            "lief",
            "LIEF",
            package_version("lief"),
            ["metadata", "sections", "imports", "exports", "protections"],
            "uv sync",
        ),
        engine(
            "ida",
            "IDA Pro · Hex-Rays",
            ida,
            ["decompile", "functions", "microcode", "variable definitions", "xref", "cfg"],
            "Install IDA Pro 9.5 with idalib; set IDA_INSTALL_DIR or IDADIR, accept the license once "
            "and select a Python 3 installation with idapyswitch.",
        ),
        *(
            engine(id, name, package_version(package), capabilities, install)
            for id, name, package, capabilities, install in PACKAGES
        ),
        engine(
            "gdb",
            "GDB/MI",
            gdb,
            ["local launch / attach", "breakpoints", "registers", "memory", "bounded tracing"],
            "Install GDB on the host. Choose local execution explicitly in Debugger.",
        ),
        engine(
            "die",
            "Detect It Easy",
            die,
            ["signature detection"],
            "Install the official Detect It Easy CLI and put diec on PATH. LIEF metadata remains available.",
        ),
        planned("x64dbg", "x64dbg", "Windows Plugin SDK bridge is planned."),
        planned("lldb", "LLDB DAP", "macOS adapter is planned."),
    ]
