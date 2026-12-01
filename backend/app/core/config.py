from functools import lru_cache
from pathlib import Path
from typing import List

from pydantic_settings import BaseSettings, SettingsConfigDict


BASE_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(BASE_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_NAME: str = "ANNAI MEDICAL"
    ENVIRONMENT: str = "development"
    DEBUG: bool = True

    DATABASE_URL: str = f"sqlite:///{(BASE_DIR / 'annai_medical.db').as_posix()}"

    JWT_SECRET_KEY: str = "dev-only-secret-key-change-before-production"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 480

    CORS_ORIGINS: str = "http://localhost:5173,http://127.0.0.1:5173"

    UPLOAD_DIR: str = "storage/invoices"
    BACKUP_DIR: str = "storage/backups"
    MAX_UPLOAD_SIZE_MB: int = 15

    DEFAULT_EXPIRY_WARNING_DAYS: int = 90
    DEFAULT_GST_PERCENT: float = 12.0

    AI_PROVIDER: str = "auto"
    AI_API_KEY: str = ""
    AI_MODEL: str = "gemini-2.5-flash"
    AI_BASE_URL: str = ""

    @property
    def cors_origins_list(self) -> List[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]

    @property
    def upload_path(self) -> Path:
        p = Path(self.UPLOAD_DIR)
        return p if p.is_absolute() else BASE_DIR / p

    @property
    def backup_path(self) -> Path:
        p = Path(self.BACKUP_DIR)
        return p if p.is_absolute() else BASE_DIR / p

    def validate_production_security(self) -> None:
        if self.ENVIRONMENT.lower() == "production":
            insecure = {
                "dev-only-secret-key-change-before-production",
                "change-this-to-a-strong-random-secret-in-production",
                "annai-medical-local-dev-secret-key-2026-change-in-prod",
            }
            if self.JWT_SECRET_KEY in insecure or len(self.JWT_SECRET_KEY) < 32:
                raise RuntimeError(
                    "Insecure JWT_SECRET_KEY configured for production. Set a >=32-character secret in backend/.env."
                )
            if "*" in self.cors_origins_list:
                raise RuntimeError("Wildcard CORS_ORIGINS is disallowed in production.")


@lru_cache
def get_settings() -> Settings:
    return Settings()
