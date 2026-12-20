"""FastAPI application entry point.

Local:   uvicorn src.main:app --reload   (from backend/)
Lambda:  src.main.handler  (API Gateway HTTP API via Mangum)
"""
from __future__ import annotations

import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .api import (admin_routes, auth_routes, check_routes, geo_routes, place_routes, public_routes, route_routes, scenario_routes,
                  simulation_routes, user_routes)
from .config import Settings, load_settings
from .services.context import AppContext, build_context, seed_builtin_scenarios

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")


def create_app(settings: Settings | None = None, ctx: AppContext | None = None) -> FastAPI:
    settings = settings or (ctx.settings if ctx else load_settings())

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        yield
        app.state.ctx.dispatcher.shutdown()

    app = FastAPI(title="VisibilitySim API", version="1.0.0", lifespan=lifespan,
                  description="Winter road fog simulation, hazard analysis and resource optimisation. "
                              "All outputs are modelled estimates from synthetic data.")
    app.state.ctx = ctx or build_context(settings)
    seed_builtin_scenarios(app.state.ctx)

    app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_credentials=True,
                       allow_methods=["GET", "POST", "PATCH", "DELETE"], allow_headers=["content-type", "x-visim-csrf",
                                                                                        "authorization"])

    @app.exception_handler(HTTPException)
    async def http_err(_: Request, exc: HTTPException):
        return JSONResponse({"error": {"status": exc.status_code, "message": exc.detail}}, status_code=exc.status_code,
                            headers=getattr(exc, "headers", None))

    @app.exception_handler(RequestValidationError)
    async def val_err(_: Request, exc: RequestValidationError):
        errs = [{"loc": list(e["loc"]), "msg": e["msg"]} for e in exc.errors()]
        return JSONResponse({"error": {"status": 422, "message": "validation failed", "details": errs}}, status_code=422)

    @app.exception_handler(Exception)
    async def unhandled(_: Request, exc: Exception):
        logging.getLogger("visim").exception("unhandled error")
        return JSONResponse({"error": {"status": 500, "message": "internal server error"}}, status_code=500)

    @app.get("/api/health", tags=["meta"])
    def health():
        return {"status": "ok", "mode": app.state.ctx.settings.mode.upper()}

    for r in (public_routes, auth_routes, user_routes, scenario_routes, check_routes, route_routes, place_routes, simulation_routes, geo_routes,
              admin_routes):
        app.include_router(r.router)
    _mount_frontend(app)
    return app


def _mount_frontend(app: FastAPI) -> None:
    """Serve frontend/dist (if built) so local mode is a single process: http://localhost:8000."""
    from pathlib import Path

    from fastapi.responses import FileResponse

    from .config import REPO_ROOT

    dist = Path(os.getenv("VISIM_FRONTEND_DIST", str(REPO_ROOT / "frontend" / "dist")))
    if not (dist / "index.html").is_file():
        return
    index = dist / "index.html"

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        if path.startswith("api/"):
            raise HTTPException(404, "not found")
        f = (dist / path).resolve()
        if path and f.is_file() and dist.resolve() in f.parents:
            return FileResponse(f)
        return FileResponse(index)


try:
    app = create_app()
except Exception:  # pragma: no cover - surfaced when running uvicorn with bad env
    logging.getLogger("visim").exception("failed to build application")
    raise


def handler(event, context):  # AWS Lambda entry point (API function)
    from mangum import Mangum

    return Mangum(app, lifespan="off")(event, context)
