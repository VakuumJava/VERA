"""Finished analysis results on disk, addressed by the content of the file they describe."""

import hashlib
import json
import os
import uuid
from pathlib import Path

from vera.config import SCHEMA_VERSION


class ArtifactCache:
    """Content-addressed files only. Analysis workers must never run database startup recovery."""

    def __init__(self, root: Path):
        self.root = root

    def cache_path(self, digest, key):
        safe = hashlib.sha256(f"{SCHEMA_VERSION}:{key}".encode()).hexdigest()
        directory = self.root / "cache" / digest
        return directory / f"{safe}.json"

    def cached(self, digest, key):
        path = self.cache_path(digest, key)
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (FileNotFoundError, ValueError):
            return None

    def cache(self, digest, key, value):
        path = self.cache_path(digest, key)
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(f".{uuid.uuid4().hex}.tmp")
        try:
            tmp.write_text(json.dumps(value, separators=(",", ":")), encoding="utf-8")
            os.replace(tmp, path)
        finally:
            tmp.unlink(missing_ok=True)
