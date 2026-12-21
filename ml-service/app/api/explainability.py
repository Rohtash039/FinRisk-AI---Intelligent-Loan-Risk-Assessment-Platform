from datetime import datetime, timezone
from fastapi import APIRouter, HTTPException, status
from app.core.model_loader import model_registry
from app.schemas.explainability import (
    GlobalExplainabilityResponse,
    LocalExplanationResponse,
)
from app.schemas.prediction import CreditRiskPredictionRequest

router = APIRouter(prefix="/explainability", tags=["Explainability"])


@router.get(
    "/global",
    response_model=GlobalExplainabilityResponse,
    summary="Global SHAP feature importance for the active model",
)
def get_global_explainability() -> GlobalExplainabilityResponse:
    """Return global TreeSHAP feature importance computed from held-out evaluation records."""
    if not model_registry.is_loaded:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "modelStatus": "not_loaded",
                "message": model_registry.last_error
                or "No trained model artifact is loaded. Global explainability unavailable.",
            },
        )

    try:
        summary = model_registry.get_global_explainability()
        return GlobalExplainabilityResponse(**summary)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={"message": "Failed to compute global explainability."},
        ) from exc


@router.post(
    "/local",
    response_model=LocalExplanationResponse,
    summary="Local TreeSHAP explanation for one loan application",
)
def get_local_explanation(payload: CreditRiskPredictionRequest) -> LocalExplanationResponse:
    """Return exact TreeSHAP feature contributions aligned to the active model pipeline."""
    if not model_registry.is_loaded:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "modelStatus": "not_loaded",
                "message": model_registry.last_error
                or "No trained model artifact is loaded. Local explanations unavailable.",
            },
        )

    try:
        explanation = model_registry.explain_local(payload.to_feature_dict())
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"message": str(exc)},
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={"message": "Failed to compute SHAP explanation."},
        ) from exc

    return LocalExplanationResponse(
        applicationId=payload.applicationId,
        explainedAt=datetime.now(timezone.utc),
        **explanation,
    )
