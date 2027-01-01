"""The local HTTP service of VERA. It listens on the loopback interface only."""

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from vera import __version__, jobs, runtime
from vera.api import (
    assistant,
    binaries,
    crypto,
    debugger,
    errors,
    functions,
    notes,
    patches,
    projects,
    service,
    solver,
)
from vera.api.guard import ORIGINS


@asynccontextmanager
async def lifespan(app):
    yield
    await jobs.close()
    await runtime.close()


app = FastAPI(
    title="VERA Analysis API", version=__version__, lifespan=lifespan, docs_url=None, redoc_url=None
)
app.add_middleware(
    TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "testserver", "tauri.localhost"]
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=ORIGINS,
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "X-VERA-Client"],
    # The desktop page is another origin and names a saved copy after this header.
    expose_headers=["Content-Disposition"],
)
errors.register(app)
for routes in (projects, binaries, functions, notes, patches, crypto, solver, debugger, assistant, service):
    app.include_router(routes.router)
app.include_router(service.socket_router)
