import os
import secrets
from pathlib import Path

DATA = Path(os.environ.get("VERA_DATA_DIR", "vera-data")).resolve()
DATA.mkdir(parents=True, exist_ok=True)
try:
    DATA.chmod(0o700)
except OSError:
    pass
TOKEN = os.environ.get("VERA_TOKEN") or secrets.token_urlsafe(32)
MAX_UPLOAD = 128 * 1024 * 1024
SCHEMA_VERSION = "vera-ir-4-ida-9.5"
FUNCTION_SCHEMA_VERSION = "hexrays-v2"


def _valid_ida(home: Path) -> bool:
    return (home / "idalib" / "python" / "idapro" / "__init__.py").is_file() and any(
        (home / name).is_file() for name in ("libidalib.so", "idalib.dll", "libidalib.dylib")
    )


def ida_home() -> Path | None:
    value = os.environ.get("IDA_INSTALL_DIR") or os.environ.get("IDADIR")
    candidates: list[Path] = [Path(value)] if value else []
    if not candidates:
        for root in (Path.home() / ".local/opt", Path("/opt"), Path("/usr/local")):
            if root.is_dir():
                candidates.extend(sorted(root.glob("ida*"), reverse=True))
        candidates.append(Path.home() / "ida-pro-9.5")
    return next((path for path in candidates if _valid_ida(path)), None)
