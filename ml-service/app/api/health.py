from datetime import datetime, timezone
from fastapi import APIRouter, Response, status
from app.core.config import get_settings
from app.core.model_loader import model_registry
from app.schemas.health import HealthResponse, ModelRegistryStatus, ReadinessResponse

router = APIRouter(tags=["Health"])


@router.get("/health", response_model=HealthResponse, summary="Service health check")
def health_check() -> HealthResponse:
    """Return service metadata and real model registry state."""
    settings = get_settings()
    bundle = model_registry.bundle

    if bundle is not None:
        registry_status = ModelRegistryStatus(
            status="loaded",
            active_model_version=bundle.model_version,
            active_model_name=bundle.model_name,
            classification_threshold=bundle.classification_threshold,
            note="Trained pipeline and feature schema loaded.",
        )
    else:
        registry_status = ModelRegistryStatus(
            status="not_loaded",
            active_model_version=None,
            note=model_registry.last_error or "No trained model artifact loaded.",
        )

    return HealthResponse(
        status="ok",
        service=settings.ml_service_name,
        version=settings.ml_service_version,
        environment=settings.app_env,
        timestamp=datetime.now(timezone.utc),
        model_registry=registry_status,
    )


@router.get("/ready", response_model=ReadinessResponse, summary="Inference readiness check")
def readiness_check(response: Response) -> ReadinessResponse:
    """Returns 200 only when a trained, validated model artifact is loaded."""
    bundle = model_registry.bundle
    if bundle is not None:
        return ReadinessResponse(
            ready=True,
            status="ready",
            model_version=bundle.model_version,
            detail=f"Model {bundle.model_name} ({bundle.model_version}) is ready for inference.",
        )

    response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    return ReadinessResponse(
        ready=False,
        status="not_ready",
        model_version=None,
        detail=model_registry.last_error or "Model artifact not loaded. Train or configure a versioned artifact.",
    )
