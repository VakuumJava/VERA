"""Tables of the project database and the steps that bring an older one up to date."""

TABLES = """
CREATE TABLE IF NOT EXISTS migrations(version INTEGER PRIMARY KEY);

CREATE TABLE IF NOT EXISTS projects(
    id TEXT PRIMARY KEY, name TEXT NOT NULL, created REAL NOT NULL, layout TEXT NOT NULL DEFAULT '{}');

CREATE TABLE IF NOT EXISTS binaries(
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, name TEXT NOT NULL, sha256 TEXT NOT NULL,
    size INTEGER NOT NULL, status TEXT NOT NULL, metadata TEXT, error TEXT, created REAL NOT NULL,
    FOREIGN KEY(project_id) REFERENCES projects(id));
CREATE INDEX IF NOT EXISTS binary_project ON binaries(project_id);

CREATE TABLE IF NOT EXISTS annotations(
    binary_id TEXT NOT NULL, address TEXT NOT NULL, name TEXT, comment TEXT NOT NULL,
    bookmark INTEGER NOT NULL, PRIMARY KEY(binary_id, address));

-- Colours live beside the notes, so an older VERA can still open this database.
CREATE TABLE IF NOT EXISTS marks(
    binary_id TEXT NOT NULL, address TEXT NOT NULL, color TEXT NOT NULL, PRIMARY KEY(binary_id, address));

-- One JSON document per file and kind: patches, types, variable names.
CREATE TABLE IF NOT EXISTS workbook(
    binary_id TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(binary_id, kind));

CREATE TABLE IF NOT EXISTS jobs(
    id TEXT PRIMARY KEY, binary_id TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL,
    message TEXT NOT NULL, progress INTEGER NOT NULL DEFAULT 0, created REAL NOT NULL, details TEXT);

CREATE TABLE IF NOT EXISTS pipelines(
    project_id TEXT PRIMARY KEY, payload TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1);

CREATE TABLE IF NOT EXISTS debug_events(
    sequence INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, kind TEXT NOT NULL,
    payload TEXT NOT NULL, created REAL NOT NULL);
CREATE INDEX IF NOT EXISTS debug_session_events ON debug_events(session_id, sequence);

CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS chats(
    id TEXT PRIMARY KEY, binary_id TEXT NOT NULL, title TEXT NOT NULL, function_address TEXT,
    function_name TEXT, mode TEXT, created REAL NOT NULL, updated REAL NOT NULL);
CREATE INDEX IF NOT EXISTS chats_of_binary ON chats(binary_id, updated);

CREATE TABLE IF NOT EXISTS chat_messages(
    id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, role TEXT NOT NULL,
    content TEXT NOT NULL, meta TEXT, created REAL NOT NULL);
CREATE INDEX IF NOT EXISTS messages_of_chat ON chat_messages(chat_id, id);

CREATE TABLE IF NOT EXISTS reviews(
    binary_id TEXT PRIMARY KEY, payload TEXT NOT NULL, created REAL NOT NULL);
"""

# Columns that early databases do not have yet: table, column, definition.
ADDED_COLUMNS = [
    ("pipelines", "revision", "INTEGER NOT NULL DEFAULT 1"),
    ("jobs", "details", "TEXT"),
]
VERSION = 5


def _tables(db):
    return {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}


def _keep_early_chats(db):
    """Chats had other table names before version 5. Move them once."""
    old = _tables(db)
    if "copilot_threads" in old and "chats" not in old:
        db.execute("ALTER TABLE copilot_threads RENAME TO chats")
    if "copilot_messages" in old and "chat_messages" not in old:
        db.execute("ALTER TABLE copilot_messages RENAME TO chat_messages")
        db.execute("ALTER TABLE chat_messages RENAME COLUMN thread_id TO chat_id")


def upgrade(db):
    _keep_early_chats(db)
    db.executescript(TABLES)
    for table, column, definition in ADDED_COLUMNS:
        if column not in {row[1] for row in db.execute(f"PRAGMA table_info({table})")}:
            db.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")
    db.executemany("INSERT OR IGNORE INTO migrations VALUES(?)", [(v,) for v in range(1, VERSION + 1)])


def recover_after_crash(db):
    """Nothing can still be running when the service starts."""
    db.execute(
        "UPDATE jobs SET status='interrupted', message='Service restarted; retry analysis' "
        "WHERE status IN ('running','queued')"
    )
    db.execute("UPDATE binaries SET status='interrupted' WHERE status IN ('analyzing','importing')")
