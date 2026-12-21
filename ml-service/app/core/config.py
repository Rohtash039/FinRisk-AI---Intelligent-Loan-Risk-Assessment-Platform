from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Environment-driven configuration for the FinRisk AI ML service."""

    app_env: str = "development"
    ml_service_name: str = "finrisk-ai-ml-service"
    ml_service_version: str = "0.2.0"
    ml_host: str = "0.0.0.0"
    ml_port: int = 8000
    ml_cors_origins: str = "http://localhost:5173,http://localhost:5000"
    ml_model_artifacts_dir: str = "./models"
    ml_model_version: str = "v1.0.0"
    ml_log_level: str = "info"

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def cors_origins_list(self) -> list[str]:
        return [origin.strip() for origin in self.ml_cors_origins.split(",") if origin.strip()]

    @property
    def artifacts_path(self) -> Path:
        raw = Path(self.ml_model_artifacts_dir)
        if raw.is_absolute():
            return raw
        return Path(__file__).resolve().parent.parent.parent / raw

    @property
    def active_model_dir(self) -> Path:
        return self.artifacts_path / self.ml_model_version


@lru_cache
def get_settings() -> Settings:
    return Settings()
