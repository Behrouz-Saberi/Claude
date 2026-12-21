from datetime import UTC, datetime, timedelta

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import Argon2Error, InvalidHashError

from .config import get_settings
from .errors import rule

_hasher = PasswordHasher()
_DUMMY = _hasher.hash("no such user")


def hash_password(password: str) -> str:
    if len(password) < 10:
        raise rule("رمز عبور باید دست‌کم ۱۰ نویسه باشد")
    return _hasher.hash(password)


def verify_password(stored: str | None, password: str) -> bool:
    """Takes the same time for a missing user, so usernames cannot be probed."""
    try:
        return _hasher.verify(stored or _DUMMY, password) and stored is not None
    except (Argon2Error, InvalidHashError):
        return False


def make_token(user_id, version: int) -> str:
    s = get_settings()
    return jwt.encode({"sub": str(user_id), "ver": version, "exp": datetime.now(UTC) + timedelta(hours=s.session_hours)},
                      s.jwt_secret, algorithm="HS256")


def read_token(token: str | None) -> dict | None:
    if not token:
        return None
    try:
        return jwt.decode(token, get_settings().jwt_secret, algorithms=["HS256"], options={"require": ["sub", "ver", "exp"]})
    except jwt.InvalidTokenError:
        return None
