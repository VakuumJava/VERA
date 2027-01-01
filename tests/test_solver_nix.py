"""Verify selection of immutable per-stage dependencies without needing a Nix host."""

import os
from pathlib import Path

import pytest

from vera.solver import sandbox as box

pytestmark = pytest.mark.skipif(os.name == "nt", reason="Nix runs on Linux only")

LIBS = "/nix/store/" + "a" * 32 + "-gcc-15.3.0-lib"
CC = "/nix/store/" + "b" * 32 + "-gcc-wrapper-15.3.0"
PYTHON = "/nix/store/" + "c" * 32 + "-python3-3.13.18"


@pytest.fixture
def tools(tmp_path, monkeypatch):
    monkeypatch.setattr(box, "NIX_TOOLS", tmp_path)
    for name, target in [
        ("cxx-libs", LIBS + "/lib"),
        ("python3", PYTHON + "/bin/python3"),
        ("g++", CC + "/bin/g++"),
    ]:
        (tmp_path / name).symlink_to(target)
    (tmp_path / "python.paths").write_text(f"{LIBS}\n{PYTHON}\n")
    (tmp_path / "cpp.paths").write_text(f"{CC}\n{LIBS}\n")
    (tmp_path / "native.paths").write_text(f"{LIBS}\n")
    (tmp_path / "compiler-path").write_text(CC + "/bin\n")
    return tmp_path


def test_native_run_gets_no_compilers_or_interpreters(tools):
    paths, args = [], []
    assert box.mount_tools("cpp", paths.append, args) == {"g++": CC + "/bin/g++"}
    assert set(paths) == {LIBS, CC}
    assert args == ["--setenv", "PATH", CC + "/bin"]
    paths, args = [], []
    assert box.mount_tools("native", paths.append, args) == {}
    assert paths == [LIBS]
    assert not args
    paths, args = [], []
    assert box.mount_tools("python", paths.append, args) == {"python3": PYTHON + "/bin/python3"}
    assert set(paths) == {LIBS, PYTHON}
    assert args == ["--setenv", "LD_LIBRARY_PATH", LIBS + "/lib"]


@pytest.mark.parametrize("value", ["", "/", "/nix/store", "/home/user", LIBS + "/..", LIBS + "/bin"])
def test_rejects_non_store_entries_before_mounting(tools, value):
    (tools / "python.paths").write_text(f"{LIBS}\n{value}\n")
    mounted = []
    with pytest.raises(box.Unavailable, match="dependency list"):
        box.mount_tools("python", mounted.append, [])
    assert not mounted


def test_no_fallback_to_system_tools_on_incomplete_package(tools):
    with pytest.raises(box.Unavailable, match="full package"):
        box.mount_tools("java", lambda path: None, [])
    (tools / "compiler-path").write_text(CC + "/bin:/usr/bin")
    with pytest.raises(box.Unavailable, match="dependency list"):
        box.mount_tools("cpp", lambda path: None, [])
    (tools / "python3").unlink()
    (tools / "python3").symlink_to(Path(CC) / "bin" / "python3")
    with pytest.raises(box.Unavailable, match="dependency list"):
        box.mount_tools("python", lambda path: None, [])
