"""List the installed npm, Python and Cargo packages with their licenses, and collect the license texts."""

import json
import subprocess
from importlib.metadata import distributions
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LEGAL = ("license", "licence", "copying", "notice")
OWN = {"@vera/frontend", "vera-analysis", "vera-desktop"}


def is_legal(name):
    return name.lower().split(".")[0].split("-")[0] in LEGAL


def text(ecosystem, name, version, path):
    return f"\n=== {ecosystem} {name} {version} / {path.name} ===\n{path.read_text(errors='replace')}\n"


def npm():
    lock = json.loads((ROOT / "package-lock.json").read_text())
    for folder, entry in lock["packages"].items():
        manifest = ROOT / folder / "package.json"
        # Packages of other platforms are in the lock but not on this disk.
        if not folder.startswith("node_modules/") or not manifest.exists():
            continue
        package = json.loads(manifest.read_text())
        name, version = package["name"], package["version"]
        row = {"name": name, "version": version, "license": package.get("license", "UNKNOWN")}
        files = sorted(f for f in manifest.parent.iterdir() if f.is_file() and is_legal(f.name))
        yield row | {"development": bool(entry.get("dev"))}, [text("npm", name, version, f) for f in files]


def python_license(meta):
    value = meta.get("License-Expression") or meta.get("License")
    if not value or value == "UNKNOWN":
        marks = [c.split(" :: ")[-1] for c in meta.get_all("Classifier", []) if c.startswith("License ::")]
        return " / ".join(marks) or "UNKNOWN"
    # Some packages put the whole license into this field.
    return value if len(value) <= 160 else value.splitlines()[0].strip() + " (full text retained)"


def python():
    for dist in distributions():
        name = dist.metadata["Name"]
        row = {"name": name, "version": dist.version, "license": python_license(dist.metadata)}
        files = [
            Path(dist.locate_file(file))
            for file in dist.files or []
            if is_legal(file.name) and any(part.endswith(".dist-info") for part in file.parts)
        ]
        yield row, [text("Python", name, dist.version, f) for f in files]


def cargo():
    command = ["cargo", "metadata", "--offline", "--locked", "--format-version", "1"]
    command += ["--manifest-path", str(ROOT / "apps/desktop/Cargo.toml")]
    metadata = json.loads(subprocess.run(command, capture_output=True, text=True, check=True).stdout)
    for package in metadata["packages"]:
        name, version = package["name"], package["version"]
        folder = Path(package["manifest_path"]).parent
        files = sorted(f for f in folder.iterdir() if f.is_file() and is_legal(f.name))
        row = {"name": name, "version": version, "license": package.get("license") or "UNKNOWN"}
        yield row, [text("Cargo", name, version, f) for f in files]


def main():
    rows, texts = [], []
    for ecosystem, packages in (("npm", npm()), ("python", python()), ("cargo", cargo())):
        for row, found in sorted(packages, key=lambda item: (item[0]["name"].lower(), item[0]["version"])):
            if row["name"] not in OWN:
                rows.append({"ecosystem": ecosystem} | row)
                texts += found
    (ROOT / "docs/dependency-licenses.json").write_text(json.dumps(rows, indent=2) + "\n")
    (ROOT / "docs/dependency-license-texts.txt").write_text("".join(texts))
    unknown = [row["name"] for row in rows if row["license"] == "UNKNOWN"]
    print(f"{len(rows)} packages, {len(texts)} license texts. Without a stated license: {unknown or 'none'}")


if __name__ == "__main__":
    main()
