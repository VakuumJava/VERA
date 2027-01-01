import os
import zlib

import pytest

from vera.analysis.bytemap import CLASSES, byte_map


def write(tmp_path, data):
    path = tmp_path / "sample.bin"
    path.write_bytes(data)
    return path


def test_cells_cover_the_file_and_separate_byte_classes(tmp_path):
    text = b"static analysis reads bytes, " * 1200
    dense = zlib.compress(os.urandom(40000))
    data = bytes(32768) + b"\xcc" * 32768 + text[:32768] + dense[:32768]
    result = byte_map(write(tmp_path, data))
    cells = result["cells"]
    assert len(cells["entropy"]) == len(cells["classes"]) == 4 ** cells["order"]
    quarter = len(cells["classes"]) // 4
    names = [CLASSES[c] for c in cells["classes"]]
    assert set(names[:quarter]) == {"empty"}
    assert set(names[quarter : 2 * quarter]) == {"fill"}
    assert set(names[2 * quarter : 3 * quarter]) == {"text"}
    # Cells of 32 bytes are too small to call anything dense. The class must stay cautious.
    assert "text" not in names[3 * quarter :]
    assert cells["entropy"][0] == 0
    assert min(cells["entropy"][3 * quarter :]) > 4


def test_dense_class_needs_enough_bytes(tmp_path):
    result = byte_map(write(tmp_path, os.urandom(4096 * 512)))
    assert result["cells"]["cell_size"] == 512
    assert {CLASSES[c] for c in result["cells"]["classes"]} == {"dense"}


def test_cloud_counts_every_triplet_of_a_small_range(tmp_path):
    path = write(tmp_path, bytes([0, 4, 8, 0, 4, 8, 255]))
    cloud = byte_map(path)["cloud"]
    points = {
        tuple(cloud["points"][i : i + 3]): cloud["points"][i + 3] for i in range(0, len(cloud["points"]), 4)
    }
    assert points == {(0, 1, 2): 2, (1, 2, 0): 1, (2, 0, 1): 1, (1, 2, 63): 1}
    assert cloud["triplets"] == 5 and not cloud["sampled"]


def test_range_is_validated_and_large_files_report_sampling(tmp_path):
    path = write(tmp_path, bytes(3 * 1024 * 1024))
    result = byte_map(path)
    assert result["cloud"]["sampled"] and result["cloud"]["bytes_read"] == 1024 * 1024
    part = byte_map(path, 4096, 8192)
    assert (part["start"], part["end"]) == ("0x1000", "0x2000")
    assert part["cells"]["cell_size"] * len(part["cells"]["entropy"]) >= 4096
    for start, end in ((10, 10), (0, 4 * 1024 * 1024), (-1, 5)):
        with pytest.raises(ValueError, match="inside the file"):
            byte_map(path, start, end)
