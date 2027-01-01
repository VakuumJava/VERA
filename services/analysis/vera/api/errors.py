"""One place that turns service errors into HTTP answers."""

from fastapi import FastAPI, Request
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

# Solver input can hold a key or a private program, so its errors never repeat it.
TOO_LONG = {
    "target": "Known output is limited to 16384 characters. Remove extra spacing or use a shorter sample.",
    "key_hex": "A key is limited to 512 hex characters.",
    "source": "Source is limited to 128 KiB.",
    "stdin": "Input is limited to 128 KiB.",
}


def _failure(status, exc, **extra):
    return JSONResponse(status_code=status, content={"detail": str(exc), **extra})


def _solver_message(path, errors):
    for issue in errors:
        if issue["type"] == "string_too_long" and issue["loc"]:
            field = issue["loc"][-1]
            if field == "source" and path == "/api/reit":
                return "Select up to 8192 characters for REIT."
            return TOO_LONG.get(field, "Invalid field or solver input size.")
    return "Invalid field or solver input size."


def register(app: FastAPI):
    @app.exception_handler(RequestValidationError)
    async def invalid_request(request: Request, exc):
        path = request.url.path
        if not path.startswith(("/api/solver/", "/api/reit")):
            return await request_validation_exception_handler(request, exc)
        return JSONResponse(
            status_code=422,
            content={"detail": _solver_message(path, exc.errors())},
            headers={"Cache-Control": "no-store"},
        )

    @app.exception_handler(KeyError)
    async def missing(request, exc):
        return _failure(404, exc.args[0])

    @app.exception_handler(ValueError)
    async def invalid_value(request, exc):
        return _failure(422, exc)

    @app.exception_handler(RuntimeError)
    async def engine_failed(request, exc):
        return _failure(503, exc, code="engine_error")

    @app.exception_handler(TimeoutError)
    async def too_slow(request, exc):
        return _failure(504, exc, code="budget_exceeded")
