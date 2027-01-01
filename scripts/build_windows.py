"""Build the portable Windows x64 archive on Linux. Needs Rust, MinGW-w64, Node.js and uv."""

from __future__ import annotations

import argparse
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import tomllib

ROOT = Path(__file__).resolve().parents[1]
TARGET = "x86_64-pc-windows-gnu"


def run(*command: str | Path, **options):
    print("$", *command[:4], flush=True)
    subprocess.run([str(part) for part in command], check=True, **{"cwd": ROOT, **options})


def source_only(requirements: Path) -> list[str]:
    """Pure Python packages published without a wheel. They are built here from the locked source."""
    wanted = set(re.findall(r"^([\w.-]+)==([^\s;]+)", requirements.read_text(), re.MULTILINE))
    lock = tomllib.loads((ROOT / "uv.lock").read_text())
    return [
        package["name"]
        for package in lock["package"]
        if (package["name"], package.get("version")) in wanted and not package.get("wheels")
    ]


def install_packages(build: Path) -> Path:
    """Put the locked Windows wheels into a plain folder, without running Windows."""
    requirements, packages = build / "requirements.txt", build / "packages"
    run("uv", "export", "--quiet", "--locked", "--no-dev", "--no-emit-project", "--output-file", requirements)
    options = ["--python-platform", "x86_64-pc-windows-msvc", "--python-version", "3.13"]
    options += ["--require-hashes", "--only-binary", ":all:"]
    for name in source_only(requirements):
        options += ["--no-binary", name]
    run("uv", "pip", "install", "--quiet", "--target", packages, *options, "--requirement", requirements)
    return packages


def build_window(build: Path) -> Path:
    """Cross-compile the window from a copy, so it does not pick up the Linux service."""
    run("npm", "run", "build")
    shutil.copytree(ROOT / "apps/frontend/dist", build / "apps/frontend/dist")
    desktop = build / "apps/desktop"
    shutil.copytree(
        ROOT / "apps/desktop", desktop, ignore=shutil.ignore_patterns("target", "gen", "resources")
    )
    # Tauri refuses to build without resources. The real ones are added by package_windows.py.
    (desktop / "resources").mkdir()
    (desktop / "resources/backend").write_text("runtime\n")
    run("rustup", "target", "add", TARGET)
    env = os.environ | {
        "CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER": "x86_64-w64-mingw32-gcc",
        "CARGO_PROFILE_RELEASE_STRIP": "true",
        # Panic messages would otherwise contain the home folder of whoever builds this.
        "CARGO_ENCODED_RUSTFLAGS": "\x1f".join(
            [f"--remap-path-prefix={Path.home()}=home", f"--remap-path-prefix={build}=vera"]
        ),
    }
    options = ["--release", "--locked", "--features", "custom-protocol", "--target", TARGET]
    run("cargo", "build", *options, "--target-dir", build / "target", cwd=desktop, env=env)
    return build / "target" / TARGET / "release/vera-desktop.exe"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "dist/windows")
    output = parser.parse_args().output.resolve()
    with TemporaryDirectory(prefix="vera-windows-") as folder:
        build = Path(folder)
        packages = install_packages(build)
        window = build_window(build)
        examples = build / "examples"
        run(sys.executable, "scripts/build_fixtures.py", "--examples", examples)
        inputs = ["--desktop", window, "--packages", packages, "--examples", examples]
        run(sys.executable, "scripts/package_windows.py", *inputs, "--output", output)


if __name__ == "__main__":
    main()
