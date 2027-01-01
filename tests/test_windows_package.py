"""Packaging checks that do not need a Windows host or a network connection."""

import hashlib
from pathlib import PurePosixPath
from zipfile import ZipFile

import pytest

from scripts import package_windows as win


def test_wheel_records_exclude_user_files_and_unused_platforms(tmp_path):
    package = tmp_path / "demo-1.dist-info"
    package.mkdir()
    (tmp_path / "module.py").write_text("pass")
    (tmp_path / "user-project.sqlite3").touch()
    (package / "RECORD").write_text(
        "module.py,,\n../../Scripts/tool.exe,,\ncache.pyc,,\n"
        "libz3.so.4.13,,\nlibz3.dylib,,\nscript.pth,,\nunicorn.lib,,\n"
    )
    assert win.runtime_files(tmp_path) == {PurePosixPath("module.py")}


def test_wheel_cannot_include_local_settings(tmp_path):
    package = tmp_path / "demo-1.dist-info"
    package.mkdir()
    (package / "RECORD").write_text(".env,,\n")
    with pytest.raises(ValueError, match="Unexpected data"):
        win.runtime_files(tmp_path)


def test_cached_download_checksum_is_verified(tmp_path, monkeypatch):
    original = tmp_path / "archive.zip"
    with ZipFile(original, "w") as upstream:
        upstream.writestr("payload.txt", "example")
    checksum = hashlib.sha256(original.read_bytes()).hexdigest()
    monkeypatch.setitem(win.DOWNLOADS, original.name, ("unused", checksum))
    assert win.dependency(tmp_path, original.name) == original
    original.write_bytes(b"damaged cache")
    with pytest.raises(ValueError, match="Invalid cached archive"):
        win.dependency(tmp_path, original.name)
    # IDA Pro is licensed per user and is never redistributed in the ZIP.
    assert not any("ida" in name for name in win.DOWNLOADS)


def test_wrong_desktop_platform_is_rejected(tmp_path):
    binary = tmp_path / "VERA.exe"
    binary.write_bytes(b"\x7fELF")
    with pytest.raises(ValueError, match="Windows x64"):
        win.check_exe(binary)
