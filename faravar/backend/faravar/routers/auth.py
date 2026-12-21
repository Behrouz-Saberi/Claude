from datetime import UTC, datetime

from fastapi import APIRouter, Response
from sqlalchemy import text

from ..authority import ACTIONS, PERMISSIONS, has_permission
from ..config import get_settings
from ..db import Context, Ctx, audit, engine
from ..errors import AppError
from ..schemas import LoginIn
from ..security import make_token, verify_password

router = APIRouter(prefix="/auth", tags=["auth"])
MAX_FAILURES, LOCK = 5, "15 minutes"


@router.post("/login")
def login(body: LoginIn, response: Response):
    # Commits before raising, so failed attempts are counted.
    with engine().begin() as conn:
        user = conn.execute(text("SELECT * FROM app_user WHERE username = :u FOR UPDATE"),
                            {"u": body.username.strip().lower()}).mappings().first()
        locked = bool(user and user["locked_until"] and user["locked_until"] > datetime.now(UTC))
        ok = verify_password(user["password_hash"] if user else None, body.password) and user["is_active"] and not locked
        if user and ok:
            conn.execute(text("UPDATE app_user SET failed_logins = 0, locked_until = NULL WHERE id = :i"), {"i": user["id"]})
        elif user and not locked:
            conn.execute(text(f"""UPDATE app_user SET
                locked_until = CASE WHEN failed_logins + 1 >= {MAX_FAILURES} THEN now() + interval '{LOCK}' END,
                failed_logins = CASE WHEN failed_logins + 1 >= {MAX_FAILURES} THEN 0 ELSE failed_logins + 1 END
                WHERE id = :i"""), {"i": user["id"]})
    if not ok:
        audit("login_failed", {"username": body.username[:100], "locked": locked})
        raise AppError(401, "LOGIN", "نام کاربری یا رمز درست نیست، یا حساب موقتاً بسته است")
    audit("login", {}, user["id"])
    s = get_settings()
    response.set_cookie("faravar_session", make_token(user["id"], user["token_version"]), max_age=s.session_hours * 3600,
                        httponly=True, samesite="strict", secure=s.cookie_secure, path="/")
    return {"ok": True}


@router.post("/logout")
def logout(response: Response):
    response.delete_cookie("faravar_session", path="/", httponly=True, samesite="strict", secure=get_settings().cookie_secure)
    return {"ok": True}


@router.get("/me")
def me(ctx: Ctx = Context):
    return {k: ctx.user[k] for k in ("id", "username", "full_name", "entity_id", "clearance")} | {
        "is_holding": ctx.is_holding,
        "is_holding_admin": "holding_admin" in ctx.roles.get(None, set()),
        "roles": [{"company_id": c, "role": r} for c, rs in ctx.roles.items() for r in sorted(rs)],
        "companies": [c | {"permissions": [p for p in PERMISSIONS if has_permission(ctx, p, c["id"])]}
                      for c in ctx.all("SELECT id, name, kind FROM v_company ORDER BY kind, name")
                      if ctx.is_holding or c["id"] in ctx.roles],
        "authority_actions": ACTIONS,
    }
