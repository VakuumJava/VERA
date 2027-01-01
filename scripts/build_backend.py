"""Package the analysis service with its own Python, so it runs without this source tree."""

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SERVICE = ROOT / "services/analysis"

# Packages with native libraries or data files that PyInstaller cannot see by itself.
WITH_DATA = ["Crypto", "capstone", "keystone", "unicorn", "z3"]
WITH_DATA_AND_METADATA = [
    "angr",
    "archinfo",
    "bitarray",
    "bitstring",
    "claripy",
    "cle",
    "keyring",
    "pygdbmi",
    "pypcode",
    "pyvex",
]
# VERA reads the versions of these from their package metadata.
METADATA = ["capstone", "keystone-engine", "lief", "unicorn", "z3-solver"]
# Loaded by name at run time, so nothing in the code imports them.
SUBMODULES = ["keyring.backends", "vera"]
HIDDEN = [
    "uvicorn.lifespan.on",
    "uvicorn.logging",
    "uvicorn.loops.auto",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.websockets.auto",
]


def options(flag, values):
    return [part for value in values for part in (flag, value)]


def build(dest):
    helpers = [f"{path}:vera/kit" for path in sorted((SERVICE / "vera/kit").glob("vera.*"))]
    command = [sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean", "--onedir"]
    command += ["--name", "vera-analysis", "--paths", str(SERVICE), "--distpath", str(dest)]
    command += ["--workpath", str(ROOT / ".vera/pyinstaller"), "--specpath", str(ROOT / ".vera")]
    command += options("--collect-all", WITH_DATA + WITH_DATA_AND_METADATA)
    command += options("--copy-metadata", METADATA + WITH_DATA_AND_METADATA)
    command += options("--collect-submodules", SUBMODULES)
    command += options("--hidden-import", HIDDEN)
    command += options("--add-data", helpers)
    # PyInstaller lists the modules of a package by importing it, so it has to find VERA too.
    env = os.environ | {"PYTHONPATH": str(SERVICE)}
    subprocess.run([*command, str(ROOT / "scripts/frozen_entry.py")], cwd=ROOT, env=env, check=True)


def drop_unused(libraries):
    """Leave out what the wheels ship for compiling or for another system. This saves about 65 MB."""
    unused = ["unicorn/lib/*.a"]
    if sys.platform.startswith("linux"):
        # libz3.so.4.13 is a second copy of libz3.so, which is the file Python opens.
        unused += ["z3/lib/*.dylib", "z3/lib/libz3.so.*"]
    for pattern in unused:
        for path in libraries.glob(pattern):
            path.unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dest", type=Path, default=ROOT / "apps/desktop/resources")
    dest = parser.parse_args().dest.resolve()
    dest.mkdir(parents=True, exist_ok=True)
    build(dest)
    drop_unused(dest / "vera-analysis/_internal")
    for name in ("LICENSE", "THIRD_PARTY_NOTICES.md", "docs/dependency-license-texts.txt"):
        shutil.copy(ROOT / name, dest)
    print(dest / "vera-analysis")


if __name__ == "__main__":
    main()
