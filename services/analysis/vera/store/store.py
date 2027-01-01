"""The project database and the imported files. One ``Store`` serves the whole application."""

import hashlib
import json
import os
import sqlite3
import time
import uuid
from contextlib import contextmanager
from pathlib import Path

from vera.config import DATA
from vera.store import schema
from vera.store.cache import ArtifactCache
from vera.store.chats import Chats


class Store(Chats, ArtifactCache):
    def __init__(self, root: Path = DATA):
        super().__init__(root)
        for name in ("artifacts", "cache", "ida"):
            (root / name).mkdir(parents=True, exist_ok=True)
        with self.db() as db:
            schema.upgrade(db)
            schema.recover_after_crash(db)

    @contextmanager
    def db(self):
        db = sqlite3.connect(self.root / "vera.sqlite3", timeout=10)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("PRAGMA foreign_keys=ON")
        try:
            yield db
            db.commit()
        finally:
            db.close()

    def projects(self):
        with self.db() as db:
            return [
                dict(r)
                for r in db.execute(
                    "SELECT p.*, (SELECT count(*) FROM binaries b WHERE b.project_id=p.id) binary_count FROM projects p ORDER BY created DESC"
                )
            ]

    def create_project(self, name):
        record = {"id": uuid.uuid4().hex, "name": name.strip(), "created": time.time()}
        if not record["name"]:
            raise ValueError("Project name cannot be blank")
        with self.db() as db:
            db.execute("INSERT INTO projects(id,name,created) VALUES(:id,:name,:created)", record)
        return record

    def project(self, project_id, compact=False):
        with self.db() as db:
            row = db.execute("SELECT * FROM projects WHERE id=?", (project_id,)).fetchone()
        if not row:
            raise KeyError("Project not found")
        result = dict(row)
        result["layout"] = json.loads(result["layout"])
        result["binaries"] = self.binaries(project_id, compact=compact)
        return result

    def import_binary(self, project_id: str, name: str, data: bytes | bytearray):
        # Importing one more artifact does not require decoding the string
        # and section tables of every other file in this project.
        with self.db() as db:
            if not db.execute("SELECT 1 FROM projects WHERE id=?", (project_id,)).fetchone():
                raise KeyError("Project not found")
        digest = hashlib.sha256(data).hexdigest()
        path = self.root / "artifacts" / digest
        if not path.exists():
            tmp = path.with_suffix(f".{uuid.uuid4().hex}.tmp")
            tmp.write_bytes(data)
            os.replace(tmp, path)
        record = {
            "id": uuid.uuid4().hex,
            "project_id": project_id,
            "name": name.replace("\\", "/").split("/")[-1][:255],
            "sha256": digest,
            "size": len(data),
            "status": "importing",
            "created": time.time(),
        }
        with self.db() as db:
            db.execute(
                "INSERT INTO binaries(id,project_id,name,sha256,size,status,created) VALUES(:id,:project_id,:name,:sha256,:size,:status,:created)",
                record,
            )
        return record

    def binary(self, binary_id, *, hide_pending=False):
        with self.db() as db:
            fields = (
                "id,project_id,name,sha256,size,status,error,created,"
                "CASE WHEN status NOT IN ('importing','analyzing') THEN metadata END metadata"
                if hide_pending
                else "*"
            )
            row = db.execute(f"SELECT {fields} FROM binaries WHERE id=?", (binary_id,)).fetchone()
        if not row:
            raise KeyError("Binary not found")
        result = dict(row)
        result["metadata"] = json.loads(result["metadata"]) if result["metadata"] else None
        return result

    def binaries(self, project_id, compact=False):
        # A project menu needs the format, never the string tables for every
        # file. Keep full metadata available for portable exports and API users.
        fields = (
            "id,project_id,name,sha256,size,status,error,created,"
            "CASE WHEN metadata IS NOT NULL THEN json_object('format',json_extract(metadata,'$.format')) END metadata"
            if compact
            else "*"
        )
        with self.db() as db:
            rows = db.execute(
                f"SELECT {fields} FROM binaries WHERE project_id=? ORDER BY created", (project_id,)
            )
            return [{**r, "metadata": json.loads(r["metadata"]) if r["metadata"] else None} for r in rows]

    def digest(self, binary_id, *, require_finished=False):
        # Do not read a potentially large string/section index to resolve an artifact.
        with self.db() as db:
            row = db.execute("SELECT sha256,status FROM binaries WHERE id=?", (binary_id,)).fetchone()
        if not row:
            raise KeyError("Binary not found")
        if require_finished and row["status"] in {"importing", "analyzing"}:
            raise ValueError("Analysis is still running. Wait for the function listings to finish.")
        return row["sha256"]

    def path(self, binary_id):
        return self.root / "artifacts" / self.digest(binary_id)

    def update_binary(self, binary_id, status, metadata=None, error=None):
        with self.db() as db:
            db.execute(
                "UPDATE binaries SET status=?,metadata=COALESCE(?,metadata),error=? WHERE id=?",
                (status, json.dumps(metadata) if metadata is not None else None, error, binary_id),
            )

    def save_job_metadata(self, job_id, metadata):
        # Serializing a large string table continues in a thread if cancelled.
        # Only that specific, still-running job may publish its result.
        with self.db() as db:
            db.execute(
                "UPDATE binaries SET metadata=? WHERE id=(SELECT binary_id FROM jobs "
                "WHERE id=? AND status='running')",
                (json.dumps(metadata), job_id),
            )

    def new_job(self, binary_id, kind):
        job = {
            "id": uuid.uuid4().hex,
            "binary_id": binary_id,
            "kind": kind,
            "status": "queued",
            "message": "Waiting for worker",
            "progress": 0,
            "created": time.time(),
        }
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            if db.execute(
                "SELECT 1 FROM jobs WHERE binary_id=? AND kind=? AND status IN ('queued','running')",
                (binary_id, kind),
            ).fetchone():
                return None
            if (
                kind == "static"
                and not db.execute(
                    "UPDATE binaries SET status='analyzing',error=NULL WHERE id=?", (binary_id,)
                ).rowcount
            ):
                raise KeyError("Binary not found")
            db.execute(
                "INSERT INTO jobs(id,binary_id,kind,status,message,progress,created) "
                "VALUES(:id,:binary_id,:kind,:status,:message,:progress,:created)",
                job,
            )
        return job

    def update_job(self, job_id, status, message, progress, details=None, *, terminal=None):
        with self.db() as db:
            changed = db.execute(
                "UPDATE jobs SET status=?,message=?,progress=?,details=? "
                "WHERE id=? AND status IN ('queued','running')",
                (status, message, progress, json.dumps(details) if details else None, job_id),
            )
            if changed.rowcount and terminal:
                db.execute(
                    "UPDATE binaries SET status=?,error=? WHERE id=(SELECT binary_id FROM jobs WHERE id=?)",
                    (*terminal, job_id),
                )
            return bool(changed.rowcount)

    def jobs(self):
        with self.db() as db:
            rows = db.execute("SELECT * FROM jobs ORDER BY created DESC LIMIT 100")
            return [{**r, "details": json.loads(r["details"]) if r["details"] else None} for r in rows]

    def annotations(self, binary_id):
        with self.db() as db:
            rows = {
                r["address"]: {**r, "bookmark": bool(r["bookmark"]), "color": None}
                for r in db.execute("SELECT * FROM annotations WHERE binary_id=?", (binary_id,))
            }
            for r in db.execute("SELECT address,color FROM marks WHERE binary_id=?", (binary_id,)):
                row = rows.setdefault(
                    r["address"],
                    {
                        "binary_id": binary_id,
                        "address": r["address"],
                        "name": None,
                        "comment": "",
                        "bookmark": False,
                        "color": None,
                    },
                )
                row["color"] = r["color"]
            return list(rows.values())

    def annotate(self, binary_id, annotation):
        self.binary(binary_id)
        key = (binary_id, annotation.address)
        with self.db() as db:
            if annotation.name or annotation.comment or annotation.bookmark:
                db.execute(
                    "INSERT OR REPLACE INTO annotations(binary_id,address,name,comment,bookmark) VALUES(?,?,?,?,?)",
                    (*key, annotation.name, annotation.comment, annotation.bookmark),
                )
            else:
                db.execute("DELETE FROM annotations WHERE binary_id=? AND address=?", key)
            if annotation.color:
                db.execute("INSERT OR REPLACE INTO marks VALUES(?,?,?)", (*key, annotation.color))
            else:
                db.execute("DELETE FROM marks WHERE binary_id=? AND address=?", key)
        return annotation.model_dump()

    def work(self, binary_id, kind, default=None):
        """The reader's own edits to one binary: patches, types and variable names."""
        with self.db() as db:
            row = db.execute(
                "SELECT payload FROM workbook WHERE binary_id=? AND kind=?", (binary_id, kind)
            ).fetchone()
        return json.loads(row[0]) if row else default

    def update_work(self, binary_id, kind, change, default=None):
        """Read, change and write in one transaction, so two quick edits both survive."""
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            if not db.execute("SELECT 1 FROM binaries WHERE id=?", (binary_id,)).fetchone():
                raise KeyError("Binary not found")
            row = db.execute(
                "SELECT payload FROM workbook WHERE binary_id=? AND kind=?", (binary_id, kind)
            ).fetchone()
            value = change(json.loads(row[0]) if row else default)
            if value:
                db.execute(
                    "INSERT OR REPLACE INTO workbook VALUES(?,?,?)", (binary_id, kind, json.dumps(value))
                )
            else:
                db.execute("DELETE FROM workbook WHERE binary_id=? AND kind=?", (binary_id, kind))
            return value

    def save_layout(self, project_id, layout):
        encoded = json.dumps(layout)
        if len(encoded) > 200000:
            raise ValueError("Layout is too large")
        with self.db() as db:
            if not db.execute("UPDATE projects SET layout=? WHERE id=?", (encoded, project_id)).rowcount:
                raise KeyError("Project not found")

    def debug_event(self, session_id, kind, payload):
        with self.db() as db:
            db.execute(
                "INSERT INTO debug_events(session_id,kind,payload,created) VALUES(?,?,?,?)",
                (session_id, kind, json.dumps(payload), time.time()),
            )
            db.execute(
                "DELETE FROM debug_events WHERE session_id=? AND sequence NOT IN (SELECT sequence FROM debug_events WHERE session_id=? ORDER BY sequence DESC LIMIT 20000)",
                (session_id, session_id),
            )

    def debug_events(self, session_id, after=0, limit=200):
        with self.db() as db:
            rows = db.execute(
                "SELECT * FROM debug_events WHERE session_id=? AND sequence>? ORDER BY sequence LIMIT ?",
                (session_id, after, min(limit, 1000)),
            ).fetchall()
        return [{**dict(row), "payload": json.loads(row["payload"])} for row in rows]

    def setting(self, key, default=None):
        with self.db() as db:
            row = db.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
        return json.loads(row[0]) if row else default

    def save_setting(self, key, value):
        with self.db() as db:
            db.execute("INSERT OR REPLACE INTO settings VALUES(?,?)", (key, json.dumps(value)))
