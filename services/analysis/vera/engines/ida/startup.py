"""Loading IDA as a library and choosing which file it opens."""

import json
import os
import shutil
import sys
from pathlib import Path

KNOWN_SUFFIXES = {".elf", ".exe", ".dll", ".so", ".dylib", ".o", ".sys", ".macho"}
DATABASE_PARTS = (".i64", ".id0", ".id1", ".id2", ".nam", ".til")


def load(install_dir):
    """Make IDA's modules importable. ``idapro`` must come before all others."""
    os.environ["IDADIR"] = str(install_dir)
    sys.path.insert(0, str(Path(install_dir) / "idalib" / "python"))
    import idapro

    return idapro


def prepare_workspace(path, directory):
    """The file IDA should open and whether it still has to analyze it.

    IDA works on a copy, so the imported file stays untouched. A finished
    database is reused as long as the imported file is the same.
    """
    source, directory = Path(path), Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    suffix = source.suffix if source.suffix.lower() in KNOWN_SUFFIXES else ".bin"
    copy = directory / ("binary" + suffix)
    database = directory / (copy.name + ".i64")
    stamp_file = directory / "binary.stamp"
    info = source.stat()
    stamp = json.dumps([info.st_size, info.st_mtime_ns])
    if copy.is_file() and database.is_file() and stamp_file.is_file() and stamp_file.read_text() == stamp:
        return str(database), False
    for part in DATABASE_PARTS:
        (directory / (copy.name + part)).unlink(missing_ok=True)
    shutil.copyfile(source, copy)
    stamp_file.write_text(stamp)
    return str(copy), True
