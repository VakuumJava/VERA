import asyncio
import os
import shutil

import pytest

from vera.config import ida_home
from vera.engines import discovery
from vera.engines.file_info import detect


def test_missing_ida_reports_no_capabilities(monkeypatch):
    monkeypatch.setattr(discovery, "ida_home", lambda: None)
    result = asyncio.run(discovery.discover())
    ida = next(e for e in result if e["id"] == "ida")
    assert ida["status"] == "unavailable"
    assert ida["capabilities"] == []
    assert "IDA_INSTALL_DIR" in ida["install"]


@pytest.mark.parametrize(
    "text, expected",
    [
        ("9.5.261026", "9.5.261026"),
        ("9.6.1", "9.6.1"),
        ("9.4.1", None),
        ("8.5.0", None),
        (None, None),
        ("garbage", None),
    ],
)
def test_supported_ida_version(text, expected):
    assert discovery.supported_ida_version(text) == expected


@pytest.mark.skipif(ida_home() is None, reason="IDA not installed")
def test_ida_discovery_reports_installed_version():
    result = asyncio.run(discovery.discover())
    ida = next(e for e in result if e["id"] == "ida")
    assert ida["status"] == "available"
    assert ida["version"] and ida["version"].startswith("9.")
    assert "decompile" in ida["capabilities"]


@pytest.mark.skipif(not (shutil.which("diec") or os.getenv("VERA_DIEC")), reason="DiE CLI not installed")
def test_real_die_signature_detection(fixtures):
    result = asyncio.run(detect(fixtures["O0"]))
    assert result["status"] == "complete"
    assert result["result"]["detects"]
    assert any(x["filetype"] == "ELF64" for x in result["result"]["detects"])
    # The engine may emit competing compiler signatures; never assert authorship.
    assert "not proof" in result["message"]
