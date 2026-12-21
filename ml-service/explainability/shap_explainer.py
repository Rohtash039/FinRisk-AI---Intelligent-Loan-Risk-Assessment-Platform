"""SHAP explainability utilities for the trained FinRisk AI XGBoost pipeline.

IMPORTANT TECHNICAL NOTE (Calibration vs. Log-Odds Space):
`shap.TreeExplainer` explains the underlying uncalibrated XGBoost booster in
raw log-odds (margin) space, where `scale_pos_weight` is baked into the tree leaves.
Because the final `defaultProbability` applies monotonic Isotonic Regression
calibration (not additive in log-odds space), every local explanation explicitly
returns both the uncalibrated margin/probability AND the final calibrated probability
along with a `calibrationNote`.

Never fabricates explanations or substitutes generic hardcoded reasons.
"""

from __future__ import annotations

import json
import math
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import shap

from preprocessing.features import (
    ALL_FEATURES,
    CATEGORICAL_FEATURES,
    NUMERIC_FEATURES,
    validate_feature_dataframe,
)

HUMAN_READABLE_LABELS: dict[str, str] = {
    "loan_amount": "Requested Loan Amount",
    "loan_term_months": "Loan Term (Months)",
    "annual_income": "Annual Income",
    "debt_to_income_ratio": "Debt-to-Income Ratio",
    "employment_years": "Employment Duration (Years)",
    "credit_score": "Credit Score",
    "credit_history_years": "Credit History Length (Years)",
    "delinquencies_2yrs": "Recent Delinquencies (2 yrs)",
    "loan_purpose": "Loan Purpose",
}

EXPLANATION_SPACE = "log_odds_uncalibrated_xgboost"
CALIBRATION_NOTE = (
    "SHAP values explain the underlying uncalibrated XGBoost model output in log-odds "
    "(margin) space, where baseValue + sum(shapValues) equals uncalibratedMargin. "
    "The final defaultProbability applies validation-fitted Isotonic Regression calibration "
    "to the uncalibrated sigmoid probability to correct for class-weight scaling."
)


def _sigmoid(x: float) -> float:
    if x >= 0:
        z = math.exp(-x)
        return 1.0 / (1.0 + z)
    z = math.exp(x)
    return z / (1.0 + z)


def _map_encoded_names_to_canonical(encoded_names: list[str]) -> list[str]:
    """Map sklearn ColumnTransformer output feature names back to canonical feature names."""
    mapped: list[str] = []
    for raw_name in encoded_names:
        if raw_name.startswith("num__"):
            mapped.append(raw_name.removeprefix("num__"))
        elif raw_name.startswith("cat__loan_purpose_"):
            mapped.append("loan_purpose")
        else:
            # Defensive fallback for future categorical columns
            cleaned = raw_name.split("__", 1)[-1]
            canonical = next(
                (feat for feat in CATEGORICAL_FEATURES if cleaned.startswith(f"{feat}_")),
                cleaned,
            )
            mapped.append(canonical)
    return mapped


def _extract_expected_value(expected_value: Any) -> float:
    if isinstance(expected_value, (list, tuple, np.ndarray)):
        arr = np.asarray(expected_value, dtype=float).ravel()
        return float(arr[-1])
    return float(expected_value)


def _aggregate_vector(
    values: np.ndarray,
    encoded_to_canonical: list[str],
) -> dict[str, float]:
    """Sum encoded SHAP values by canonical feature (exact additivity)."""
    totals = {feat: 0.0 for feat in ALL_FEATURES}
    for val, canonical in zip(values, encoded_to_canonical):
        totals[canonical] = totals.get(canonical, 0.0) + float(val)
    return totals


class CreditRiskShapExplainer:
    """Thread-safe TreeSHAP explainer bound to a fitted sklearn Pipeline."""

    def __init__(self, pipeline: Any, model_name: str, model_version: str) -> None:
        if "preprocessor" not in pipeline.named_steps or "model" not in pipeline.named_steps:
            raise ValueError("Pipeline must contain 'preprocessor' and 'model' steps.")

        self.pipeline = pipeline
        self.preprocessor = pipeline.named_steps["preprocessor"]
        self.model = pipeline.named_steps["model"]
        self.model_name = model_name
        self.model_version = model_version

        self.encoded_feature_names = [str(n) for n in self.preprocessor.get_feature_names_out()]
        self.encoded_to_canonical = _map_encoded_names_to_canonical(self.encoded_feature_names)

        self.explainer = shap.TreeExplainer(self.model)
        self.base_value = _extract_expected_value(self.explainer.expected_value)

    def _compute_shap_matrix(self, X_transformed: np.ndarray) -> np.ndarray:
        raw_values = self.explainer.shap_values(X_transformed)
        if isinstance(raw_values, list):
            # Binary classifier list output -> class 1 (default)
            return np.asarray(raw_values[-1], dtype=float)
        arr = np.asarray(raw_values, dtype=float)
        if arr.ndim == 3:
            return arr[:, :, -1]
        return arr

    def explain_local(
        self,
        feature_row: dict[str, Any],
        classification_threshold: float,
        calibrator: Any | None = None,
        calibration_applied: bool = False,
    ) -> dict[str, Any]:
        """Compute exact local TreeSHAP contributions for one validated borrower row."""
        df = pd.DataFrame([feature_row])
        validated = validate_feature_dataframe(df)
        X_transformed = self.preprocessor.transform(validated)

        shap_matrix = self._compute_shap_matrix(X_transformed)
        shap_row = shap_matrix[0]
        # Read expected_value after shap_values(): SHAP 0.54+ populates the exact
        # XGBoost bias term lazily on the first shap_values() call.
        base_value = _extract_expected_value(self.explainer.expected_value)
        self.base_value = base_value

        aggregated = _aggregate_vector(shap_row, self.encoded_to_canonical)
        shap_sum = float(sum(aggregated.values()))
        uncalibrated_margin = float(self.model.predict(X_transformed, output_margin=True)[0])
        uncalibrated_prob = float(np.clip(_sigmoid(uncalibrated_margin), 0.0, 1.0))

        if calibration_applied and calibrator is not None:
            calibrated_prob = float(
                np.clip(calibrator.predict(np.array([uncalibrated_prob]))[0], 0.0, 1.0)
            )
        else:
            calibrated_prob = uncalibrated_prob

        prediction = int(calibrated_prob >= classification_threshold)

        contributions: list[dict[str, Any]] = []
        for feat in ALL_FEATURES:
            sv = aggregated[feat]
            raw_val = validated.iloc[0][feat]
            if isinstance(raw_val, (np.floating, np.integer)):
                display_val: float | int | str = float(raw_val) if feat in NUMERIC_FEATURES else str(raw_val)
            else:
                display_val = raw_val if not pd.isna(raw_val) else None  # type: ignore[assignment]

            contributions.append(
                {
                    "featureName": feat,
                    "displayName": HUMAN_READABLE_LABELS.get(feat, feat),
                    "featureValue": display_val,
                    "shapValue": round(sv, 6),
                    "absShapValue": round(abs(sv), 6),
                    "direction": "increases_risk" if sv >= 0 else "decreases_risk",
                }
            )

        # Sort by absolute impact descending
        contributions.sort(key=lambda item: item["absShapValue"], reverse=True)

        top_increasing = [c for c in contributions if c["shapValue"] > 0][:5]
        top_decreasing = [c for c in contributions if c["shapValue"] < 0][:5]

        additivity_diff = abs((base_value + shap_sum) - uncalibrated_margin)

        return {
            "modelName": self.model_name,
            "modelVersion": self.model_version,
            "explanationMethod": "TreeSHAP",
            "explanationSpace": EXPLANATION_SPACE,
            "calibrationApplied": calibration_applied,
            "calibrationNote": CALIBRATION_NOTE if calibration_applied else "No post-hoc calibration applied; SHAP matches raw log-odds output.",
            "baseValue": round(base_value, 6),
            "shapSum": round(shap_sum, 6),
            "uncalibratedMargin": round(uncalibrated_margin, 6),
            "uncalibratedProbability": round(uncalibrated_prob, 6),
            "defaultProbability": round(calibrated_prob, 6),
            "classificationThreshold": round(classification_threshold, 4),
            "prediction": prediction,
            "riskLabel": "high_risk" if prediction == 1 else "low_risk",
            "additivityError": round(additivity_diff, 8),
            "rawEncodedFeatureCount": len(self.encoded_feature_names),
            "contributions": contributions,
            "topRiskIncreasing": top_increasing,
            "topRiskDecreasing": top_decreasing,
        }

    def compute_global_shap(
        self,
        features_df: pd.DataFrame,
        sample_description: str,
    ) -> dict[str, Any]:
        """Compute exact global TreeSHAP feature importance on a real evaluation dataframe."""
        validated = validate_feature_dataframe(features_df)
        X_transformed = self.preprocessor.transform(validated)
        shap_matrix = self._compute_shap_matrix(X_transformed)
        self.base_value = _extract_expected_value(self.explainer.expected_value)

        # Aggregate encoded columns into canonical feature matrix preserving additivity
        canonical_matrix = np.zeros((len(validated), len(ALL_FEATURES)), dtype=float)
        col_index = {feat: idx for idx, feat in enumerate(ALL_FEATURES)}
        for enc_idx, canonical_name in enumerate(self.encoded_to_canonical):
            canonical_matrix[:, col_index[canonical_name]] += shap_matrix[:, enc_idx]

        mean_abs = np.mean(np.abs(canonical_matrix), axis=0)
        mean_signed = np.mean(canonical_matrix, axis=0)
        total_mean_abs = float(np.sum(mean_abs)) or 1.0

        features_out: list[dict[str, Any]] = []
        for idx, feat in enumerate(ALL_FEATURES):
            features_out.append(
                {
                    "featureName": feat,
                    "displayName": HUMAN_READABLE_LABELS.get(feat, feat),
                    "meanAbsShap": round(float(mean_abs[idx]), 6),
                    "meanShap": round(float(mean_signed[idx]), 6),
                    "importancePct": round(float(mean_abs[idx] / total_mean_abs * 100.0), 2),
                }
            )

        features_out.sort(key=lambda item: item["meanAbsShap"], reverse=True)

        return {
            "modelName": self.model_name,
            "modelVersion": self.model_version,
            "method": "TreeSHAP",
            "explanationSpace": EXPLANATION_SPACE,
            "baseValue": round(self.base_value, 6),
            "sampleSize": int(len(validated)),
            "sampleDescription": sample_description,
            "computedAt": datetime.now(timezone.utc).isoformat(),
            "features": features_out,
        }

    def get_booster_gain_fallback(self) -> dict[str, Any]:
        """Return native XGBoost gain importance if precomputed global SHAP cache is absent."""
        booster = self.model.get_booster()
        raw_scores = booster.get_score(importance_type="gain")

        totals = {feat: 0.0 for feat in ALL_FEATURES}
        for key, score in raw_scores.items():
            # XGBoost maps columns as f0, f1, ...
            if key.startswith("f") and key[1:].isdigit():
                idx = int(key[1:])
                if idx < len(self.encoded_to_canonical):
                    totals[self.encoded_to_canonical[idx]] += float(score)

        total_gain = sum(totals.values()) or 1.0
        features_out = [
            {
                "featureName": feat,
                "displayName": HUMAN_READABLE_LABELS.get(feat, feat),
                "meanAbsShap": round(totals[feat], 6),
                "meanShap": None,
                "importancePct": round(totals[feat] / total_gain * 100.0, 2),
            }
            for feat in ALL_FEATURES
        ]
        features_out.sort(key=lambda item: item["importancePct"], reverse=True)

        return {
            "modelName": self.model_name,
            "modelVersion": self.model_version,
            "method": "xgboost_gain_fallback",
            "explanationSpace": "tree_split_gain",
            "baseValue": round(self.base_value, 6),
            "sampleSize": None,
            "sampleDescription": "Precomputed global TreeSHAP summary not found; reporting XGBoost split gain.",
            "computedAt": datetime.now(timezone.utc).isoformat(),
            "features": features_out,
        }


def save_global_shap_summary(summary: dict[str, Any], output_path: Path) -> Path:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)
    return output_path
