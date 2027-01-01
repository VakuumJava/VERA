"""Compile synthetic fixtures, measure real engines; never execute fixture binaries."""

import argparse
import asyncio
import hashlib
import json
import platform
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services/analysis"))
from vera.analysis.binary import inspect_binary  # noqa: E402
from vera.engines.pool import IdaSession  # noqa: E402


async def main(args):
    report = {
        "platform": platform.platform(),
        "python": platform.python_version(),
        "command": "uv run python scripts/benchmark.py --ida",
        "scope": "Synthetic unoptimized ELF fixtures, single run per IDA size; no UI throughput claim.",
        "results": [],
    }
    with tempfile.TemporaryDirectory(prefix="vera-benchmark-") as directory:
        root = Path(directory)
        for count in [16, 256, 2048]:
            source = root / f"functions-{count}.c"
            source.write_text(
                "#include <stdint.h>\n"
                + "\n".join(
                    f"__attribute__((noinline)) uint64_t fn_{i}(uint64_t x) {{ return (x ^ {i}ULL) + {i + 1}ULL; }}"
                    for i in range(count)
                )
                + "\nint main(void) { return (int)fn_0(1); }\n"
            )
            binary = source.with_suffix("")
            subprocess.run(["gcc", "-O0", "-g", str(source), "-o", str(binary)], check=True)
            durations = []
            for _ in range(3):
                start = time.perf_counter()
                metadata = inspect_binary(str(binary))
                durations.append(time.perf_counter() - start)
            row = {
                "fixture_functions": count,
                "bytes": binary.stat().st_size,
                "sha256": hashlib.sha256(binary.read_bytes()).hexdigest(),
                "lief_median_seconds": round(statistics.median(durations), 4),
                "lief_functions": len(metadata["functions"]),
            }
            if args.ida:
                session = IdaSession(binary, root / f"ida-{count}")
                try:
                    start = time.perf_counter()
                    summary = await session.request()
                    row["ida_cold_seconds"] = round(time.perf_counter() - start, 4)
                    row["ida_functions"] = len(summary["functions"])
                    function = next(f for f in summary["functions"] if f["name"] == "fn_0")
                    start = time.perf_counter()
                    await session.request("detail", address=function["address"])
                    row["ida_first_decompile_seconds"] = round(time.perf_counter() - start, 4)
                    start = time.perf_counter()
                    await session.request("detail", address=function["address"])
                    row["ida_repeat_decompile_seconds"] = round(time.perf_counter() - start, 4)
                finally:
                    session.close()
            report["results"].append(row)
    Path(args.output).write_text(json.dumps(report, indent=2) + "\n")
    print(args.output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--ida", action="store_true")
    parser.add_argument("--output", default=".vera/benchmark.json")
    asyncio.run(main(parser.parse_args()))
