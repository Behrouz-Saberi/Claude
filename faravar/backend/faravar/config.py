from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="FARAVAR_", env_file=".env", extra="ignore")

    owner_dsn: str = ""  # migrations and CLI only
    app_dsn: str = ""
    jwt_secret: str = Field(default="", repr=False)
    session_hours: int = 8
    cookie_secure: bool = True
    evidence_dir: Path = Path("/data/evidence")
    max_upload_mb: int = 25


@lru_cache
def get_settings() -> Settings:
    return Settings()
