"""Projects: the list, one project with its files, layout and portable copies."""

import asyncio
import json

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import JSONResponse, Response

from vera import importing, runtime
from vera.analysis.binary import is_executable, normalized_metadata
from vera.api.guard import private
from vera.config import MAX_UPLOAD
from vera.models import LayoutUpdate, ProjectCreate
from vera.store import portable

router = APIRouter(prefix="/api/projects", dependencies=private)
MAX_PORTABLE = 96 * 1024 * 1024


async def read_upload(file, limit, too_large):
    """The whole file, or ``too_large`` as soon as it passes the limit."""
    data = bytearray()
    try:
        while chunk := await file.read(1024 * 1024):
            data.extend(chunk)
            if len(data) > limit:
                raise too_large
    finally:
        await file.close()
    return data


async def start_or_conflict(binary_id):
    job = await importing.start_analysis(binary_id)
    if not job:
        raise HTTPException(409, "Analysis already running")
    return job


def snapshot(project_id, compact=False):
    project = runtime.store.project(project_id, compact=compact)
    for binary in project["binaries"]:
        if binary["status"] in {"importing", "analyzing"}:
            binary["metadata"] = None
        elif not compact and binary["metadata"]:
            summary = runtime.store.cached(binary["sha256"], "functions") or {}
            binary["metadata"] = normalized_metadata(binary["metadata"], summary.get("imagebase"))
    return project


@router.get("")
def list_projects():
    return runtime.store.projects()


@router.post("")
def create_project(request: ProjectCreate):
    return runtime.store.create_project(request.name)


@router.get("/{project_id}")
def get_project(project_id: str, compact: bool = False):
    return JSONResponse(snapshot(project_id, compact=compact))


@router.put("/{project_id}/layout")
def save_layout(project_id: str, request: LayoutUpdate):
    runtime.store.save_layout(project_id, request.layout)
    return {"saved": True}


@router.post("/{project_id}/binaries")
async def import_binary(project_id: str, file: UploadFile = File(...)):
    too_large = HTTPException(413, "Binary exceeds the 128 MiB import limit")
    data = await read_upload(file, MAX_UPLOAD, too_large)
    if not data:
        raise HTTPException(422, "The selected file is empty")
    if not is_executable(data):
        raise HTTPException(422, "Select an ELF, PE or thin Mach-O executable")
    binary = await asyncio.to_thread(runtime.store.import_binary, project_id, file.filename or "binary", data)
    return {"binary": binary, "job": await start_or_conflict(binary["id"])}


@router.get("/{project_id}/portable")
def export_portable(project_id: str):
    return portable.export_project(runtime.store, project_id)


@router.post("/import")
async def import_portable(file: UploadFile = File(...)):
    too_large = ValueError("Portable project exceeds the 96 MiB upload limit")
    data = await read_upload(file, MAX_PORTABLE, too_large)
    value = await asyncio.to_thread(portable.PortableProject.model_validate_json, data)
    project = await asyncio.to_thread(portable.import_project, runtime.store, value)
    # Listings inside a project file are never trusted. They are built again here.
    for binary in project["binaries"]:
        await start_or_conflict(binary["id"])
    return project


@router.get("/{project_id}/export")
def export_manifest(project_id: str):
    """Names, notes and metadata without the files themselves."""
    project = snapshot(project_id)
    project["annotations"] = {b["id"]: runtime.store.annotations(b["id"]) for b in project["binaries"]}
    return Response(
        json.dumps({"format": "vera-project-manifest-v1", "project": project}, indent=2),
        media_type="application/json",
        headers={"Content-Disposition": 'attachment; filename="vera-project.json"'},
    )
