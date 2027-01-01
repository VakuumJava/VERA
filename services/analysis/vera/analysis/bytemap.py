"""Byte statistics for the Map view.

Everything here is a measurement of the stored file. A class describes the
observed bytes of one cell and never names a file format, packer or cipher.
"""

import math
from collections import Counter
from pathlib import Path

MIN_CELL = 32
CELL_SAMPLE = 8192
CLOUD_SAMPLE = 1024 * 1024
CLOUD_WINDOWS = 64
CLOUD_POINTS = 24000
# Six bits per axis keep ASCII, opcode and pointer clusters apart.
_QUANTIZE = bytes(value >> 2 for value in range(256))
_PRINTABLE = bytes(range(0x20, 0x7F)) + b"\t\n\r"
CLASSES = ("empty", "fill", "text", "mixed", "dense")


def _entropy(counts, total):
    return -sum((n / total) * math.log2(n / total) for n in counts.values())


def _random_entropy(length):
    """Entropy expected from `length` uniformly random bytes (Miller-Madow bias correction).

    512 random bytes measure about 7.6 bits, not 8. Comparing a short sample
    against 8 would hide compressed data in small files.
    """
    return 8 - 255 / (2 * length * math.log(2))


def _classify(sample, counts, value):
    total = len(sample)
    byte, most = counts.most_common(1)[0]
    if most >= total * 0.9:
        return 0 if byte == 0 else 1
    printable = total - len(sample.translate(None, _PRINTABLE))
    if printable >= total * 0.85:
        return 2
    # Below 256 bytes compressed data and ordinary code measure alike.
    return 4 if total >= 256 and value >= _random_entropy(total) - 0.3 else 3


def grid_order(span):
    """Largest Hilbert grid, up to 64 x 64, that keeps at least MIN_CELL bytes per cell."""
    order = 2
    while order < 6 and span / 4 ** (order + 1) >= MIN_CELL:
        order += 1
    return order


def cell_map(stream, start, end):
    span = end - start
    order = grid_order(span)
    size = max(1, math.ceil(span / 4**order))
    entropy, classes = [], []
    sampled = False
    for offset in range(start, end, size):
        stream.seek(offset)
        length = min(size, end - offset)
        sample = stream.read(min(length, CELL_SAMPLE))
        sampled |= length > CELL_SAMPLE
        counts = Counter(sample)
        value = _entropy(counts, len(sample))
        entropy.append(round(value, 3))
        classes.append(_classify(sample, counts, value))
    return {
        "order": order,
        "cell_size": size,
        "entropy": entropy,
        "classes": classes,
        "class_names": list(CLASSES),
        # A 64-byte cell can hold at most six bits per byte.
        "ceiling": round(min(8.0, math.log2(min(size, CELL_SAMPLE))) if size > 1 else 1.0, 3),
        "sampled": sampled,
    }


def byte_cloud(stream, start, end):
    """Count consecutive byte triplets. Coordinates are the first, second and third byte >> 2."""
    span = end - start
    counts: Counter = Counter()
    read = 0
    if span <= CLOUD_SAMPLE:
        windows = [(start, span)]
    else:
        width = CLOUD_SAMPLE // CLOUD_WINDOWS
        step = (span - width) / (CLOUD_WINDOWS - 1)
        windows = [(start + int(i * step), width) for i in range(CLOUD_WINDOWS)]
    for offset, length in windows:
        stream.seek(offset)
        data = stream.read(length).translate(_QUANTIZE)
        read += len(data)
        counts.update(zip(data, data[1:], data[2:]))
    ranked = counts.most_common(CLOUD_POINTS)
    points: list[int] = []
    for (x, y, z), n in ranked:
        points += (x, y, z, n)
    return {
        "axis": 64,
        "points": points,
        "distinct": len(counts),
        "shown": len(ranked),
        "triplets": sum(counts.values()),
        "bytes_read": read,
        "sampled": read < span,
    }


def byte_map(path, start=0, end=None):
    source = Path(path)
    total = source.stat().st_size
    end = total if end is None else end
    if not 0 <= start < end <= total:
        raise ValueError("Select a byte range inside the file")
    with source.open("rb") as stream:
        return {
            "start": hex(start),
            "end": hex(end),
            "total": total,
            "cells": cell_map(stream, start, end),
            "cloud": byte_cloud(stream, start, end),
        }
