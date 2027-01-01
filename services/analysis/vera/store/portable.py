"""Portable JSON projects. Imported analysis is regenerated from hash-checked originals."""

import base64
import hashlib
import json

from pydantic import Field

from vera.analysis.binary import is_executable
from vera.editing import patches
from vera.models import Annotation, Model, PatchEdit, SavedPipeline, UserTypes, VariableName

LIMIT = 64 * 1024 * 1024


class PortableBinary(Model):
    name: str = Field(min_length=1, max_length=255)
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    data: str = Field(max_length=90 * 1024 * 1024)
    annotations: list[Annotation] = Field(default_factory=list, max_length=10000)
    patches: list[PatchEdit] = Field(default_factory=list, max_length=patches.MAX_RUNS)
    types: UserTypes | None = None
    names: list[VariableName] = Field(default_factory=list, max_length=20000)


def check_variable_key(key):
    """A variable is named by its function, its Hex-Rays number and the name IDA gave it."""
    try:
        address, symbol, text = json.loads(key)
        valid = isinstance(symbol, (str, type(None))) and isinstance(text, str) and int(address, 16) >= 0
    except (ValueError, TypeError):
        valid = False
    if not valid:
        raise ValueError("This variable cannot be named")


class PortableProject(Model):
    format: str = Field(pattern=r"^vera-portable-project-v[123]$")
    name: str = Field(min_length=1, max_length=120)
    layout: dict = Field(default_factory=dict)
    binaries: list[PortableBinary] = Field(max_length=100)
    pipeline: SavedPipeline | None = None


def export_project(store, project_id):
    project = store.project(project_id)
    if sum(b["size"] for b in project["binaries"]) > LIMIT:
        raise ValueError("Portable project export is limited to 64 MiB of binary content")
    with store.db() as db:
        row = db.execute("SELECT payload FROM pipelines WHERE project_id=?", (project_id,)).fetchone()
    return PortableProject(
        format="vera-portable-project-v3",
        name=project["name"],
        layout=project["layout"],
        pipeline=SavedPipeline.model_validate_json(row[0]) if row else None,
        binaries=[
            PortableBinary(
                name=b["name"],
                sha256=b["sha256"],
                data=base64.b64encode(store.path(b["id"]).read_bytes()).decode(),
                annotations=[
                    Annotation.model_validate({k: v for k, v in a.items() if k != "binary_id"})
                    for a in store.annotations(b["id"])
                ],
                patches=[
                    PatchEdit(offset=offset, bytes=value)
                    for offset, value in store.work(b["id"], "patches", [])
                ],
                types=store.work(b["id"], "types"),
                names=[
                    VariableName(key=key, name=name) for key, name in store.work(b["id"], "names", {}).items()
                ],
            )
            for b in project["binaries"]
        ],
    ).model_dump()


def import_project(store, project):
    if len(json.dumps(project.layout)) > 200000:
        raise ValueError("Project layout exceeds 200 KiB")
    decoded, total = [], 0
    for binary in project.binaries:
        data = base64.b64decode(binary.data, validate=True)
        total += len(data)
        if total > LIMIT:
            raise ValueError("Portable project exceeds 64 MiB of binary content")
        if hashlib.sha256(data).hexdigest() != binary.sha256:
            raise ValueError(f"SHA-256 mismatch for {binary.name}")
        if not is_executable(data):
            raise ValueError("Portable project contains an unsupported binary")
        for name in binary.names:
            check_variable_key(name.key)
        runs, _undo = patches.edit(
            [],
            [(int(e.offset, 16), bytes.fromhex(e.bytes)) for e in binary.patches],
            len(data),
            lambda offset, length, data=data: data[offset : offset + length],
        )
        decoded.append((data, runs))
    result = store.create_project(project.name)
    store.save_layout(result["id"], project.layout)
    for binary, (data, runs) in zip(project.binaries, decoded):
        imported = store.import_binary(result["id"], binary.name, data)
        store.update_binary(imported["id"], "imported")
        for annotation in binary.annotations:
            store.annotate(imported["id"], annotation)
        store.update_work(imported["id"], "patches", lambda _, runs=runs: patches.encode_runs(runs))
        if binary.types:
            # IDA reads these again with the first listing they belong to.
            store.update_work(imported["id"], "types", lambda _, t=binary.types: t.model_dump())
        store.update_work(
            imported["id"], "names", lambda _, n=binary.names: {v.key: v.name for v in n if v.name}
        )
    if project.pipeline:
        with store.db() as db:
            db.execute(
                "INSERT INTO pipelines(project_id,payload) VALUES(?,?)",
                (result["id"], project.pipeline.model_dump_json()),
            )
    return store.project(result["id"])
