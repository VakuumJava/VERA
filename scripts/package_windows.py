"""Assemble the portable Windows x64 ZIP from fresh desktop and service builds."""

from __future__ import annotations

import argparse
import csv
import hashlib
from pathlib import Path, PurePosixPath
import shutil
import struct
from tempfile import TemporaryDirectory
from urllib.request import urlopen
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
NAME = "VERA-Windows"
FILENAME = NAME + "-x64.zip"
DOWNLOADS = {
    "python.zip": (
        "https://www.python.org/ftp/python/3.13.17/python-3.13.17-embed-amd64.zip",
        "9e35319bffedab8b36ad44d8f377cb4f1733bcec257a0b6d04d94f01486ddb38",
    ),
    "webview2.nupkg": (
        "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/"
        "1.0.3124.44/microsoft.web.webview2.1.0.3124.44.nupkg",
        "31d61a59a5d5ae2ef5dcb9f175b626c1d64218217f879701ec73ed8fd74b65ae",
    ),
}
EXAMPLES = ("transform.c", "transform-O0", "transform-O2", "callers.c", "callers", "byte_map.c", "byte-map")


def digest(path: Path) -> str:
    checksum = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024**2), b""):
            checksum.update(block)
    return checksum.hexdigest()


def dependency(cache: Path, name: str) -> Path:
    url, expected = DOWNLOADS[name]
    path = cache / name
    if not path.exists():
        cache.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(dir=cache) as tmp:
            part = Path(tmp) / name
            print(f"Downloading {name}", flush=True)
            with urlopen(url, timeout=120) as response, part.open("wb") as out:
                shutil.copyfileobj(response, out, 1024**2)
            if digest(part) != expected:
                raise ValueError(f"Checksum mismatch for {name}")
            part.replace(path)
    elif digest(path) != expected:
        raise ValueError(f"Invalid cached archive {path}. Remove this file and retry.")
    return path


def check_exe(path: Path):
    with path.open("rb") as stream:
        if stream.read(2) == b"MZ":
            stream.seek(60)
            location = stream.read(4)
            if len(location) == 4:
                stream.seek(struct.unpack("<I", location)[0])
                if stream.read(6) == b"PE\0\0\x64\x86":
                    return
    raise ValueError(f"Expected a Windows x64 executable at {path}")


def runtime_files(packages: Path):
    """Use wheel RECORDs from a clean uv sync. Ignore generated caches and local extras."""
    names: set[PurePosixPath] = set()
    for record in packages.glob("*.dist-info/RECORD"):
        with record.open(encoding="utf-8", newline="") as stream:
            for row in csv.reader(stream):
                name = PurePosixPath(row[0].replace(chr(92), "/"))
                # Console launchers are not used and contain paths of the build machine.
                if name.is_absolute() or ".." in name.parts or ":" in str(name) or name.parts[0] == "bin":
                    continue
                if (
                    "__pycache__" in name.parts
                    or name.suffix.lower()
                    in {
                        ".pyc",
                        ".pth",
                        ".lib",
                        ".so",
                        ".dylib",
                    }
                    or ".so." in name.name
                ):
                    continue
                if name.name in {"direct_url.json", "uv_cache.json"}:
                    continue
                if name.name.lower() in {".env", "cookies"} or name.suffix.lower() in {
                    ".db",
                    ".sqlite",
                    ".sqlite3",
                    ".log",
                    ".key",
                    ".pfx",
                    ".p12",
                }:
                    raise ValueError(f"Unexpected data in the runtime {name}")
                path = packages / name
                if not path.resolve(strict=True).is_relative_to(packages.resolve()) or path.is_symlink():
                    raise ValueError(f"Non-portable dependency {name}")
                names.add(name)
    return names


def add_service(archive: ZipFile, packages: Path, cache: Path):
    prefix = f"{NAME}/resources/python"
    files = runtime_files(packages)
    for required in (
        "z3/lib/libz3.dll",
        "z3/lib/msvcp140.dll",
        "unicorn/lib/unicorn.dll",
        "capstone/lib/capstone.dll",
        "keystone/keystone.dll",
        "pyvex/lib/pyvex.dll",
        "fastapi/__init__.py",
        "uvicorn/__init__.py",
        "angr/__init__.py",
    ):
        if PurePosixPath(required) not in files:
            raise ValueError(f"Missing Windows dependency {required}")
    with ZipFile(dependency(cache, "python.zip")) as python:
        for member in python.namelist():
            if member != "python313._pth":
                archive.writestr(f"{prefix}/{member}", python.read(member))
    archive.writestr(f"{prefix}/python313._pth", b"python313.zip\r\n.\r\npackages\r\n")
    archive.write(packages / "z3/lib/msvcp140.dll", f"{prefix}/msvcp140.dll")
    for name in sorted(files):
        archive.write(packages / name, f"{prefix}/packages/{name}")
    source = ROOT / "services/analysis/vera"
    for path in sorted(source.rglob("*")):
        if path.is_file() and path.suffix in {".py", ".h", ".rs", ".js", ".lua"}:
            if path.is_symlink() or not path.resolve().is_relative_to(source):
                raise ValueError(f"Unexpected service link {path}")
            archive.write(path, f"{prefix}/vera/{path.relative_to(source).as_posix()}")


def package(desktop: Path, packages: Path, examples: Path, cache: Path, output: Path):
    check_exe(desktop)
    output.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output) as tmp:
        path = Path(tmp) / FILENAME
        with ZipFile(path, "w", compression=ZIP_DEFLATED, compresslevel=4) as archive:
            archive.write(desktop, f"{NAME}/VERA.exe")
            with ZipFile(dependency(cache, "webview2.nupkg")) as sdk:
                loader = sdk.read("runtimes/win-x64/native/WebView2Loader.dll")
                archive.writestr(f"{NAME}/WebView2Loader.dll", loader)
                for text in ("LICENSE.txt", "NOTICE.txt"):
                    archive.writestr(f"{NAME}/docs/WebView2-{text}", sdk.read(text))
            add_service(archive, packages, cache)
            archive.write(ROOT / "packaging/windows/README.txt", f"{NAME}/README.txt")
            for name in ("LICENSE", "THIRD_PARTY_NOTICES.md"):
                archive.write(ROOT / name, f"{NAME}/{name}")
            for notice in ("dependency-licenses.json", "dependency-license-texts.txt"):
                archive.write(ROOT / "docs" / notice, f"{NAME}/docs/{notice}")
            for font in ("JetBrainsMono", "Inter"):
                notice = font + "-OFL.txt"
                archive.write(ROOT / "apps/frontend/public/fonts" / notice, f"{NAME}/docs/{notice}")
            for example in EXAMPLES:
                archive.write(examples / example, f"{NAME}/examples/{example}")
            for ext in ("py", "h", "rs", "lua", "js"):
                source = ROOT / f"services/analysis/vera/kit/vera.{ext}"
                archive.write(source, f"{NAME}/examples/solver/{source.name}")
            names = archive.namelist()
            if len(names) != len({n.casefold() for n in names}):
                raise ValueError("Duplicate or case-colliding paths in the Windows package")
        with ZipFile(path) as archive:
            failed = archive.testzip()
            if failed:
                raise ValueError(f"Invalid ZIP member {failed}")
        checksum = path.with_suffix(".zip.sha256")
        checksum.write_text(f"{digest(path)}  {FILENAME}\n", encoding="ascii")
        path.replace(output / path.name)
        checksum.replace(output / checksum.name)
    print(output / FILENAME)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--desktop", type=Path, required=True, help="Release vera-desktop.exe with embedded UI"
    )
    parser.add_argument(
        "--packages", type=Path, required=True, help="Clean Windows x64 production Lib/site-packages"
    )
    parser.add_argument("--examples", type=Path, required=True, help="Output of build_fixtures.py --examples")
    parser.add_argument("--cache", type=Path, default=ROOT / ".vera/windows-cache")
    parser.add_argument("--output", type=Path, default=ROOT / "dist/windows")
    package(**vars(parser.parse_args()))
