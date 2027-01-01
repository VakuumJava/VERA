"""Revisioned project drafts. Imported provenance is a reference, never a proof."""

import json

from vera.models import SavedPipeline


class PipelineConflict(Exception):
    pass


def load_draft(store, project_id):
    store.project(project_id)
    with store.db() as db:
        row = db.execute(
            "SELECT payload,revision FROM pipelines WHERE project_id=?", (project_id,)
        ).fetchone()
    return {
        "revision": row["revision"] if row else 0,
        "pipeline": json.loads(row["payload"]) if row else None,
    }


def save_draft(store, project_id, pipeline: SavedPipeline, expected_revision=None):
    store.project(project_id)
    with store.db() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT revision FROM pipelines WHERE project_id=?", (project_id,)).fetchone()
        revision = row[0] if row else 0
        if expected_revision is not None and expected_revision != revision:
            raise PipelineConflict(
                "The project draft changed in another window. Review the saved version before replacing it."
            )
        revision += 1
        db.execute(
            "INSERT INTO pipelines(project_id,payload,revision) VALUES(?,?,?) ON CONFLICT(project_id) DO UPDATE SET payload=excluded.payload,revision=excluded.revision",
            (project_id, pipeline.model_dump_json(), revision),
        )
    return {"revision": revision, "pipeline": pipeline.model_dump()}
