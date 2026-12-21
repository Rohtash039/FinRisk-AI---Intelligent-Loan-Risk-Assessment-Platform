from datetime import datetime
from typing import Literal
from pydantic import BaseModel, Field


class ModelRegistryStatus(BaseModel):
    """Reports real status of the versioned credit risk model artifact."""

    status: Literal["loaded", "not_loaded"]
    active_model_version: str | None = None
    active_model_name: str | None = None
    classification_threshold: float | None = None
    note: str = Field(default="")


class HealthResponse(BaseModel):
    """Structured response returned by GET /health."""

    status: Literal["ok"] = "ok"
    service: str
    version: str
    environment: str
    timestamp: datetime
    model_registry: ModelRegistryStatus


class ReadinessResponse(BaseModel):
    """Structured response returned by GET /ready."""

    ready: bool
    status: Literal["ready", "not_ready"]
    model_version: str | None = None
    detail: str
