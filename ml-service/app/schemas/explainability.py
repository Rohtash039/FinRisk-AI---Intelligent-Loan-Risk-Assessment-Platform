"""Pydantic schemas for SHAP global and local explainability endpoints."""

from datetime import datetime
from typing import Literal
from pydantic import BaseModel, Field


class ShapContribution(BaseModel):
    featureName: str
    displayName: str
    featureValue: float | int | str | None = None
    shapValue: float
    absShapValue: float = Field(..., ge=0.0)
    direction: Literal["increases_risk", "decreases_risk"]


class LocalExplanationResponse(BaseModel):
    applicationId: str | None = None
    modelName: str
    modelVersion: str
    explanationMethod: Literal["TreeSHAP"] = "TreeSHAP"
    explanationSpace: str
    calibrationApplied: bool
    calibrationNote: str
    baseValue: float
    shapSum: float
    uncalibratedMargin: float
    uncalibratedProbability: float = Field(..., ge=0.0, le=1.0)
    defaultProbability: float = Field(..., ge=0.0, le=1.0)
    classificationThreshold: float = Field(..., ge=0.0, le=1.0)
    prediction: Literal[0, 1]
    riskLabel: Literal["low_risk", "high_risk"]
    additivityError: float = Field(..., ge=0.0)
    rawEncodedFeatureCount: int
    contributions: list[ShapContribution]
    topRiskIncreasing: list[ShapContribution]
    topRiskDecreasing: list[ShapContribution]
    explainedAt: datetime


class GlobalFeatureImportanceItem(BaseModel):
    featureName: str
    displayName: str
    meanAbsShap: float = Field(..., ge=0.0)
    meanShap: float | None = None
    importancePct: float = Field(..., ge=0.0, le=100.0)


class GlobalExplainabilityResponse(BaseModel):
    modelName: str
    modelVersion: str
    method: str
    explanationSpace: str
    baseValue: float
    sampleSize: int | None = None
    sampleDescription: str
    computedAt: str
    features: list[GlobalFeatureImportanceItem]
