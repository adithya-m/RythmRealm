"""Application configuration loaded from environment variables."""
import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent


class Config:
    SECRET_KEY = os.environ.get("RHYTHMREALM_SECRET_KEY") or ""
    SQLALCHEMY_DATABASE_URI = os.environ.get(
        "RHYTHMREALM_DATABASE_URL",
        f"sqlite:///{(BASE_DIR / 'instance' / 'rythmrealm.sqlite3').as_posix()}",
    )
    SQLALCHEMY_TRACK_MODIFICATIONS = False
    SESSION_COOKIE_HTTPONLY = True
    SESSION_COOKIE_SAMESITE = "Lax"
    SESSION_COOKIE_SECURE = os.environ.get("RHYTHMREALM_SECURE_COOKIE", "false").lower() == "true"
    PERMANENT_SESSION_LIFETIME = 60 * 60 * 24 * 7
    MAX_CONTENT_LENGTH = 1024 * 1024
