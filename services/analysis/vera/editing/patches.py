"""Byte edits kept beside a project file. The imported original is never written.

Runs are sorted, never overlap and never contain a byte equal to the original,
so an edit that restores the old value disappears by itself.
"""

MAX_CHANGED = 256 * 1024
MAX_RUNS = 4096


def merge(runs, offset, data, original):
    """Lay ``data`` over ``runs``. ``original`` holds the file bytes of the same range."""
    end = offset + len(data)
    result = []
    for start, value in runs:
        stop = start + len(value)
        if stop <= offset or start >= end:
            result.append((start, value))
            continue
        if start < offset:
            result.append((start, value[: offset - start]))
        if stop > end:
            result.append((end, value[end - start :]))
    index = 0
    while index < len(data):
        if data[index] == original[index]:
            index += 1
            continue
        stop = index
        while stop < len(data) and data[stop] != original[stop]:
            stop += 1
        result.append((offset + index, bytes(data[index:stop])))
        index = stop
    result.sort()
    joined = []
    for start, value in result:
        if joined and joined[-1][0] + len(joined[-1][1]) == start:
            joined[-1] = (joined[-1][0], joined[-1][1] + value)
        else:
            joined.append((start, value))
    return joined


def overlay(data, offset, runs):
    """The bytes of a range with the edits applied."""
    result = bytearray(data)
    end = offset + len(result)
    for start, value in runs:
        stop = start + len(value)
        if stop <= offset or start >= end:
            continue
        low, high = max(start, offset), min(stop, end)
        result[low - offset : high - offset] = value[low - start : high - start]
    return bytes(result)


def decode_runs(payload):
    return [(int(offset, 16), bytes.fromhex(value)) for offset, value in payload or []]


def encode_runs(runs):
    return [[hex(offset), value.hex()] for offset, value in runs]


def section_at(sections, offset):
    return next(
        (
            s
            for s in sections
            if s.get("file_size") and int(s["offset"], 16) <= offset < int(s["offset"], 16) + s["file_size"]
        ),
        None,
    )


def describe(runs, sections, read):
    """Public rows: where each run is, what was there and what is there now."""
    rows = []
    for offset, value in runs:
        section = section_at(sections, offset)
        mapped = section and section.get("mapped")
        rows.append(
            {
                "offset": hex(offset),
                "address": hex(int(section["address"], 16) + offset - int(section["offset"], 16))
                if mapped
                else None,
                "section": section["name"] if section else None,
                "length": len(value),
                "original": read(offset, len(value)).hex(),
                "bytes": value.hex(),
            }
        )
    return rows


def edit(runs, edits, size, read):
    """Apply edits in order. Returns the new runs and the edits that undo them."""
    previous = []
    for offset, data in edits:
        if not data:
            raise ValueError("Enter at least one byte")
        if offset + len(data) > size:
            raise ValueError("This change reaches past the end of the file. A patch cannot grow the file.")
        original = read(offset, len(data))
        previous.append((offset, overlay(original, offset, runs)))
        runs = merge(runs, offset, data, original)
    if sum(len(value) for _, value in runs) > MAX_CHANGED or len(runs) > MAX_RUNS:
        raise ValueError("A file can hold up to 256 KiB of changed bytes in 4096 places")
    return runs, list(reversed(previous))


def apply_to_file(path, runs):
    data = bytearray(path.read_bytes())
    for offset, value in runs:
        data[offset : offset + len(value)] = value
    return bytes(data)
