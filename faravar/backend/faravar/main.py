import logging

from fastapi import APIRouter, FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DBAPIError
from starlette.exceptions import HTTPException

from .config import get_settings
from .db import audit, engine
from .errors import AppError, from_database
from .routers import analysis, auth, control, processes, registry, workflow

log = logging.getLogger("faravar")


def create_app() -> FastAPI:
    if len(get_settings().jwt_secret) < 32:
        raise RuntimeError("FARAVAR_JWT_SECRET must be at least 32 characters")
    app = FastAPI(title="Faravar", version="0.1.0", docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None)
    api = APIRouter(prefix="/api/v1")
    for r in (auth, registry, processes, workflow, control, analysis):
        api.include_router(r.router)

    @api.get("/health", tags=["health"])
    def health():
        with engine().connect() as c:
            c.exec_driver_sql("SELECT 1")
        return {"ok": True}

    app.include_router(api)

    def reply(request: Request, e: AppError) -> JSONResponse:
        user = getattr(request.state, "user_id", None)
        if e.audit:
            action, payload, company = e.audit
            audit(action, payload, user, company)
        elif e.status == 403:  # AC-24
            audit("access_denied", {"method": request.method, "path": request.url.path, "code": e.code, "detail": jsonable_encoder(e.detail)}, user)
        return JSONResponse({"code": e.code, "message_fa": e.message_fa, "detail": jsonable_encoder(e.detail)}, e.status)

    @app.exception_handler(AppError)
    def app_error(request: Request, e: AppError):
        return reply(request, e)

    @app.exception_handler(DBAPIError)
    def database_error(request: Request, e: DBAPIError):
        err = from_database(e)
        if err.status == 500:
            log.exception("database error", exc_info=e)
        return reply(request, err)

    @app.exception_handler(RequestValidationError)
    def invalid(request: Request, e: RequestValidationError):
        fields = [{"field": ".".join(str(x) for x in i["loc"][1:]), "message": i["msg"]} for i in e.errors()]
        return JSONResponse({"code": "INVALID", "message_fa": "برخی فیلدها درست پر نشده‌اند", "detail": {"fields": fields}}, 422)

    @app.exception_handler(HTTPException)
    def http_error(request: Request, e: HTTPException):
        return JSONResponse({"code": "HTTP", "message_fa": "نشانی یا روش درخواست درست نیست", "detail": None}, e.status_code)

    @app.exception_handler(Exception)
    def crash(request: Request, e: Exception):
        log.exception("unhandled", exc_info=e)
        return JSONResponse({"code": "SERVER", "message_fa": "خطای سامانه", "detail": None}, 500)

    return app
