"""Create the x86-64 NixOS archive from a VERA desktop build and a frozen service."""

import argparse
from hashlib import sha256
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
NAME = "VERA-NixOS"
FILENAME = f"{NAME}-x86_64.tar.gz"


def package(portable: Path, resources: Path | None, output: Path):
    output.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=output) as temp:
        stage = Path(temp) / NAME
        app = stage / "app"
        examples = app / "examples"
        (examples / "solver").mkdir(parents=True)
        (stage / "docs").mkdir()
        for name in ("VERA", "README.md", "default.nix", "solver.nix"):
            shutil.copy2(ROOT / "packaging/nixos" / name, stage / name)
        (stage / "VERA").chmod(0o755)
        for name in ("vera-desktop", "vera.png"):
            shutil.copy2(portable / name, app / name)
        for name in (
            "byte-map",
            "byte_map.c",
            "callers",
            "callers.c",
            "transform-O0",
            "transform-O2",
            "transform.c",
        ):
            shutil.copy2(portable / "examples" / name, examples / name)
            (examples / name).chmod(0o644)
        for ext in ("py", "h", "js", "lua", "rs"):
            shutil.copy2(ROOT / f"services/analysis/vera/kit/vera.{ext}", examples / "solver")
        for name in ("LICENSE", "THIRD_PARTY_NOTICES.md"):
            shutil.copy2(ROOT / name, stage)
        for name in ("dependency-licenses.json", "dependency-license-texts.txt"):
            shutil.copy2(ROOT / "docs" / name, stage / "docs")
        for font in ("JetBrainsMono", "Inter"):
            shutil.copy2(ROOT / f"apps/frontend/public/fonts/{font}-OFL.txt", stage / "docs")
        runtime = app / "resources" / "vera-analysis"
        if resources is None:
            subprocess.run(
                [sys.executable, ROOT / "scripts/build_backend.py", "--dest", app / "resources"],
                cwd=ROOT,
                check=True,
            )
        else:
            shutil.copytree(resources / "vera-analysis", runtime, symlinks=True)
            for name in ("THIRD_PARTY_NOTICES.md", "dependency-license-texts.txt"):
                shutil.copy2(resources / name, app / "resources")
        for binary in (app / "vera-desktop", runtime / "vera-analysis"):
            if not binary.is_file() or not os.access(binary, os.X_OK):
                raise ValueError(f"Missing executable {binary.name}")
        for path in stage.rglob("*"):
            if path.is_symlink() and (
                path.readlink().is_absolute() or not path.resolve(strict=True).is_relative_to(stage)
            ):
                raise ValueError(f"Non-portable link: {path}")
        archive = Path(temp) / FILENAME
        subprocess.run(
            [
                "tar",
                "--sort=name",
                "--mtime=@0",
                "--owner=0",
                "--group=0",
                "--numeric-owner",
                "-I",
                "pigz -n" if shutil.which("pigz") else "gzip -n",
                "-cf",
                archive,
                "-C",
                temp,
                NAME,
            ],
            check=True,
        )
        digest = sha256()
        with archive.open("rb") as stream:
            for block in iter(lambda: stream.read(2**20), b""):
                digest.update(block)
        checksum = Path(temp) / (FILENAME + ".sha256")
        checksum.write_text(f"{digest.hexdigest()}  {FILENAME}\n")
        archive.replace(output / FILENAME)
        checksum.replace(output / checksum.name)
        print(output / FILENAME)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--portable", type=Path, default=ROOT / "dist/VERA-linux-x86_64")
    parser.add_argument("--resources", type=Path, help="Reuse resources from a current build_backend.py run")
    parser.add_argument("--output", type=Path, default=ROOT / "dist/nixos")
    args = parser.parse_args()
    package(args.portable.resolve(), args.resources, args.output.resolve())
