from datetime import datetime, timezone
from fastapi import APIRouter, HTTPException, status
from app.core.model_loader import model_registry
from app.schemas.prediction import (
    CreditRiskPredictionRequest,
    CreditRiskPredictionResponse,
)

router = APIRouter(tags=["Prediction"])


@router.post(
    "/predict",
    response_model=CreditRiskPredictionResponse,
    summary="Predict loan default probability",
)
def predict_credit_risk(payload: CreditRiskPredictionRequest) -> CreditRiskPredictionResponse:
    """Generate a real default probability using the loaded trained pipeline.

    Returns HTTP 503 if no trained model artifact is available.
    """
    if not model_registry.is_loaded:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "modelStatus": "not_loaded",
                "message": model_registry.last_error
                or "No trained model artifact is loaded. Predictions are unavailable.",
            },
        )

    try:
        result = model_registry.predict(payload.to_feature_dict())
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"message": str(exc)},
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={"message": "Prediction execution failed."},
        ) from exc

    return CreditRiskPredictionResponse(
        applicationId=payload.applicationId,
        defaultProbability=result["defaultProbability"],
        prediction=result["prediction"],
        riskLabel=result["riskLabel"],
        classificationThreshold=result["classificationThreshold"],
        modelName=result["modelName"],
        modelVersion=result["modelVersion"],
        modelStatus=result["modelStatus"],
        predictedAt=datetime.now(timezone.utc),
    )
