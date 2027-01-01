"""Compile our own test fixtures; never run an imported executable."""

import argparse
import shutil
import subprocess
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--examples", type=Path, help="Write source and static examples to this folder")
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
out = args.examples.resolve() if args.examples else root / "tests/fixtures/bin"
out.mkdir(parents=True, exist_ok=True)
compiler = shutil.which("gcc") or shutil.which("clang")
if not compiler:
    raise SystemExit("Install GCC or Clang to build test fixtures")
source = root / "tests/fixtures/transform.c"
flags = []
if args.examples:
    # Keep build machine paths out of the distributed DWARF source locations.
    shutil.copyfile(source, out / source.name)
    source = Path(source.name)
    flags.append(f"-fdebug-prefix-map={out}=.")
for level in (0, 2):
    path = out / f"transform-O{level}"
    subprocess.run(
        [
            compiler,
            f"-O{level}",
            "-g",
            "-fno-inline",
            *flags,
            "-o",
            str(path),
            str(source),
        ],
        cwd=out if args.examples else None,
        check=True,
    )
    if args.examples:
        path.chmod(0o644)
    print(path)

callers = root / "tests/fixtures/callers.c"
if args.examples:
    shutil.copyfile(callers, out / callers.name)
    callers = Path(callers.name)
target = out / "callers"
subprocess.run([compiler, "-O0", "-o", str(target), str(callers)], cwd=out, check=True)
target.chmod(0o644)
print(target)

indexed = root / "tests/fixtures/byte_map.c"
if args.examples:
    shutil.copyfile(indexed, out / indexed.name)
    indexed = Path(indexed.name)
target = out / "byte-map"
subprocess.run([compiler, "-O0", "-g", *flags, "-o", target.name, str(indexed)], cwd=out, check=True)
target.chmod(0o644)
print(target)

if not args.examples:
    # Produce more rows than all three viewing windows and the operation picker.
    # Use real compiler output so the test also exercises source/address links.
    count = 720
    listing = out / "long-chart.c"
    listing.write_text(
        "void chart(unsigned *out, unsigned count) {\n"
        + "".join(f"    out[{i}] = count + {i + 1};\n" for i in range(count))
        + "}\n"
        + f"int main(int n, char **argv) {{ unsigned series[{count}]; chart(series, n); return series[20]; }}\n"
    )
    target = out / "long-chart"
    subprocess.run(
        [compiler, "-O0", "-g", "-fno-inline", "-o", target.name, listing.name], cwd=out, check=True
    )
    target.chmod(0o644)
    print(target)
