"""Pydantic request and response contracts for credit risk prediction APIs.

Supports camelCase feature payloads derived cleanly from the backend
`LoanApplication` Mongoose schema (via `toMLFeaturePayload()`).
Contact PII (name, email, phone, employer) and protected personal characteristics
are intentionally excluded.
"""

from datetime import datetime
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, model_validator

AllowedLoanPurpose = Literal["personal", "home", "vehicle", "education", "business", "other"]


class CreditRiskPredictionRequest(BaseModel):
    """Validated non-PII borrower feature payload for POST /predict."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    applicationId: str | None = Field(
        default=None,
        max_length=64,
        description="Optional FinRisk reference ID (e.g., FR-2026-000001).",
    )
    requestedLoanAmount: float = Field(
        ..., gt=0, le=50_000_000, description="Requested loan amount in USD."
    )
    loanTermMonths: int = Field(..., ge=6, le=360, description="Loan term in months.")
    annualIncome: float = Field(..., ge=0, le=100_000_000, description="Gross annual income in USD.")
    debtToIncomeRatio: float | None = Field(
        default=None,
        ge=0,
        le=100,
        description="Monthly debt payments divided by monthly income (%). Derived if omitted.",
    )
    monthlyIncome: float | None = Field(
        default=None, ge=0, le=10_000_000, description="Used to derive DTI when debtToIncomeRatio is omitted."
    )
    monthlyDebtPayment: float | None = Field(
        default=None, ge=0, le=10_000_000, description="Used to derive DTI when debtToIncomeRatio is omitted."
    )
    employmentYears: float = Field(
        ..., ge=0, le=60, description="Employment duration in years (top-coded at 10 in LendingClub)."
    )
    creditScore: int = Field(..., ge=300, le=850, description="Bureau credit score.")
    creditHistoryYears: float = Field(..., ge=0, le=80, description="Years since earliest credit line.")
    latePayments: int = Field(
        ...,
        ge=0,
        le=200,
        description="30+ DPD delinquencies mapped to LendingClub delinq_2yrs (2-year window caveat).",
    )
    loanPurpose: AllowedLoanPurpose = Field(..., description="Mapped FinRisk loan purpose category.")

    @model_validator(mode="after")
    def ensure_dti_available(self) -> "CreditRiskPredictionRequest":
        if self.debtToIncomeRatio is not None:
            return self
        if self.monthlyIncome is not None and self.monthlyDebtPayment is not None:
            if self.monthlyIncome <= 0:
                raise ValueError("monthlyIncome must be greater than 0 to derive debtToIncomeRatio.")
            derived = (self.monthlyDebtPayment / self.monthlyIncome) * 100.0
            if derived < 0 or derived > 100:
                raise ValueError("Derived debtToIncomeRatio must fall within 0 to 100%.")
            self.debtToIncomeRatio = round(derived, 2)
            return self
        raise ValueError(
            "Provide either debtToIncomeRatio or both monthlyIncome and monthlyDebtPayment."
        )

    def to_feature_dict(self) -> dict[str, object]:
        """Convert validated camelCase API payload into canonical ML pipeline feature dict."""
        return {
            "loan_amount": float(self.requestedLoanAmount),
            "loan_term_months": int(self.loanTermMonths),
            "annual_income": float(self.annualIncome),
            "debt_to_income_ratio": float(self.debtToIncomeRatio),  # type: ignore[arg-type]
            "employment_years": float(self.employmentYears),
            "credit_score": float(self.creditScore),
            "credit_history_years": float(self.creditHistoryYears),
            "delinquencies_2yrs": float(self.latePayments),
            "loan_purpose": self.loanPurpose,
        }


class CreditRiskPredictionResponse(BaseModel):
    """Response returned by POST /predict."""

    applicationId: str | None = None
    defaultProbability: float = Field(..., ge=0.0, le=1.0)
    prediction: Literal[0, 1] = Field(
        ..., description="Binary classification using validation-selected threshold (1=default risk, 0=lower risk)."
    )
    riskLabel: Literal["low_risk", "high_risk"]
    classificationThreshold: float = Field(..., ge=0.0, le=1.0)
    modelName: str
    modelVersion: str
    modelStatus: Literal["ready"] = "ready"
    predictedAt: datetime
