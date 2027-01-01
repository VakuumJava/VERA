"""Measure REIT on synthetic byte chains or indexed comparisons with known inputs."""

import argparse
import hashlib
import json
from statistics import median
from time import perf_counter

from vera.reit.inverse import analyze


def benchmark(size: int, steps: int, repeats: int) -> dict:
    helpers = ("add8", "sub8", "rol8", "ror8")
    source = "\n".join(f"x = {helpers[i % 4]}(x, {i * 7 + 1})" for i in range(steps))
    target = bytes(i & 255 for i in range(size)).hex()
    return measure(source, target, steps, repeats)


def benchmark_map(size: int, repeats: int) -> dict:
    order = list(reversed(range(size)))
    terms = " && ".join(f"(row[{i}]==ref[{j:#x}])" for i, j in enumerate(order))
    source = f"int f(void) {{ if ({terms}) return 1; return 0; }}"
    data = bytes(range(size))
    return measure(source, data.hex(), size, repeats, expected=data[::-1].hex())


def measure(source: str, target: str, steps: int, repeats: int, expected: str | None = None) -> dict:
    durations = []
    digest = None
    for _ in range(repeats):
        start = perf_counter()
        result = analyze(source, mode="bytes", target=target)
        durations.append((perf_counter() - start) * 1000)
        if not result["verified"]:
            raise RuntimeError("REIT replay did not pass.")
        if expected is not None and result["value"] != expected:
            raise RuntimeError("The index map returned the wrong bytes.")
        this_digest = hashlib.sha256(json.dumps(result, sort_keys=True).encode()).hexdigest()
        if digest is not None and digest != this_digest:
            raise RuntimeError("Results changed between repeated analyses.")
        digest = this_digest
    return {
        "bytes": len(target) // 2,
        ("comparisons" if expected is not None else "steps"): steps,
        "n": repeats,
        "median_ms": round(median(durations), 3),
        "first_ms": round(durations[0], 3),
        "digest": digest,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--index-map", action="store_true", help="Measure indexed byte comparisons")
    if parser.parse_args().index_map:
        measurements = [benchmark_map(n, 25) for n in (6, 18, 128, 256)]
    else:
        measurements = [benchmark(*case) for case in ((12, 4, 50), (1024, 16, 7), (8192, 64, 3))]
    print(json.dumps(measurements, indent=2))
