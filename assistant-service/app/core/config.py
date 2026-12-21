from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Environment-driven settings for the FinRisk AI LangGraph Assistant."""

    app_env: str = "development"
    assistant_service_name: str = "finrisk-ai-assistant-service"
    assistant_service_version: str = "0.1.0"
    assistant_host: str = "0.0.0.0"
    assistant_port: int = 8001
    assistant_cors_origins: str = "http://localhost:5173,http://localhost:5000"

    gemini_api_key: str = ""
    gemini_generation_model: str = "gemini-2.5-flash"
    gemini_generation_timeout_ms: int = 25000

    backend_api_url: str = "http://localhost:5000/api/v1"
    internal_service_secret: str = ""
    backend_tool_timeout_ms: int = 15000

    assistant_max_query_chars: int = 2000
    assistant_max_history_messages: int = 8
    assistant_max_context_chars: int = 12000
    assistant_recursion_limit: int = 12

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.assistant_cors_origins.split(",") if o.strip()]

    @property
    def gemini_configured(self) -> bool:
        val = self.gemini_api_key.strip()
        return bool(val and "<" not in val)

    @property
    def internal_secret_configured(self) -> bool:
        val = self.internal_service_secret.strip()
        return bool(val and len(val) >= 16 and "<" not in val)


@lru_cache
def get_settings() -> Settings:
    return Settings()
