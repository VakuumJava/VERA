"""Saved conversations with the assistant and its review of each file."""

import json
import time
import uuid


class Chats:
    """Part of ``Store``. Expects ``self.db()``."""

    def chats(self, binary_id):
        with self.db() as db:
            rows = db.execute(
                "SELECT c.*, (SELECT count(*) FROM chat_messages m WHERE m.chat_id=c.id) messages "
                "FROM chats c WHERE c.binary_id=? ORDER BY c.updated DESC",
                (binary_id,),
            )
            return [dict(row) for row in rows]

    def chat(self, chat_id):
        with self.db() as db:
            row = db.execute("SELECT * FROM chats WHERE id=?", (chat_id,)).fetchone()
        if not row:
            raise KeyError("Chat not found")
        return dict(row)

    def create_chat(self, binary_id, title, function_address=None, function_name=None, mode="ANALYST"):
        now = time.time()
        record = {
            "id": uuid.uuid4().hex,
            "binary_id": binary_id,
            "title": (title or "").strip()[:120] or "New chat",
            "function_address": function_address,
            "function_name": function_name,
            "mode": mode,
            "created": now,
            "updated": now,
        }
        with self.db() as db:
            db.execute(
                "INSERT INTO chats(id,binary_id,title,function_address,function_name,mode,created,updated) "
                "VALUES(:id,:binary_id,:title,:function_address,:function_name,:mode,:created,:updated)",
                record,
            )
        return record

    def update_chat(self, chat_id, **changes):
        values = {
            k: v for k, v in changes.items() if k in {"title", "function_address", "function_name", "mode"}
        }
        if "title" in values:
            values["title"] = (values["title"] or "").strip()[:120]
            if not values["title"]:
                raise ValueError("Chat title cannot be blank")
        values["updated"] = time.time()
        assignments = ", ".join(f"{column}=:{column}" for column in values)
        with self.db() as db:
            changed = db.execute(f"UPDATE chats SET {assignments} WHERE id=:id", {**values, "id": chat_id})
            if not changed.rowcount:
                raise KeyError("Chat not found")
        return self.chat(chat_id)

    def delete_chat(self, chat_id):
        with self.db() as db:
            if not db.execute("DELETE FROM chats WHERE id=?", (chat_id,)).rowcount:
                raise KeyError("Chat not found")
            db.execute("DELETE FROM chat_messages WHERE chat_id=?", (chat_id,))

    def chat_messages(self, chat_id):
        self.chat(chat_id)
        with self.db() as db:
            rows = db.execute("SELECT * FROM chat_messages WHERE chat_id=? ORDER BY id", (chat_id,))
            return [{**row, "meta": json.loads(row["meta"]) if row["meta"] else None} for row in rows]

    def add_message(self, chat_id, role, content, meta=None):
        now = time.time()
        with self.db() as db:
            if not db.execute("UPDATE chats SET updated=? WHERE id=?", (now, chat_id)).rowcount:
                raise KeyError("Chat not found")
            db.execute(
                "INSERT INTO chat_messages(chat_id,role,content,meta,created) VALUES(?,?,?,?,?)",
                (chat_id, role, content, json.dumps(meta) if meta is not None else None, now),
            )

    def review(self, binary_id):
        with self.db() as db:
            row = db.execute("SELECT payload FROM reviews WHERE binary_id=?", (binary_id,)).fetchone()
        return json.loads(row["payload"]) if row else None

    def save_review(self, binary_id, payload):
        with self.db() as db:
            db.execute(
                "INSERT OR REPLACE INTO reviews(binary_id,payload,created) VALUES(?,?,?)",
                (binary_id, json.dumps(payload, separators=(",", ":")), time.time()),
            )
