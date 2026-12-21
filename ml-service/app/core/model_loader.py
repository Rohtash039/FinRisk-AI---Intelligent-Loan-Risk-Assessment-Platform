"""Versioned ML artifact loader and TreeSHAP explainer holder for FastAPI.

Never fabricates predictions or explanations when artifacts are missing.
"""

from __future__ import annotations

import json
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd

from explainability.shap_explainer import CreditRiskShapExplainer
from preprocessing.features import ALL_FEATURES, validate_feature_dataframe


@dataclass
class LoadedModelBundle:
    model_version: str
    model_name: str
    pipeline: Any
    calibrator: Any | None
    classification_threshold: float
    calibration_applied: bool
    features: list[str]
    metadata: dict[str, Any]
    explainer: CreditRiskShapExplainer | None
    global_shap_summary: dict[str, Any] | None
    global_shap_path: Path | None = None
    global_shap_mtime: float | None = None


class ModelRegistry:
    """Thread-safe holder for the active trained model artifact bundle."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._bundle: LoadedModelBundle | None = None
        self._last_error: str | None = None

    @property
    def is_loaded(self) -> bool:
        return self._bundle is not None

    @property
    def last_error(self) -> str | None:
        return self._last_error

    @property
    def bundle(self) -> LoadedModelBundle | None:
        return self._bundle

    def load_from_dir(self, model_dir: Path) -> bool:
        """Attempt to load a complete versioned artifact directory + SHAP explainer."""
        with self._lock:
            pipeline_path = model_dir / "pipeline.joblib"
            metadata_path = model_dir / "metadata.json"
            schema_path = model_dir / "feature_schema.json"
            calibrator_path = model_dir / "calibrator.joblib"
            global_shap_path = model_dir / "global_shap.json"

            if not model_dir.is_dir():
                self._bundle = None
                self._last_error = f"Model artifact directory not found: {model_dir.name}"
                return False

            missing = [p.name for p in (pipeline_path, metadata_path, schema_path) if not p.is_file()]
            if missing:
                self._bundle = None
                self._last_error = f"Incomplete model artifacts in {model_dir.name}; missing: {missing}"
                return False

            try:
                with open(metadata_path, "r", encoding="utf-8") as f:
                    metadata = json.load(f)
                with open(schema_path, "r", encoding="utf-8") as f:
                    schema = json.load(f)

                schema_features = schema.get("all_features", [])
                if schema_features != ALL_FEATURES:
                    raise ValueError(
                        f"Feature schema mismatch: artifact expects {schema_features}, service expects {ALL_FEATURES}"
                    )

                pipeline = joblib.load(pipeline_path)
                calibrator = None
                cal_applied = bool(metadata.get("calibration_applied", False))
                if cal_applied:
                    if not calibrator_path.is_file():
                        raise FileNotFoundError("Metadata requires calibrator.joblib, but file is missing.")
                    calibrator = joblib.load(calibrator_path)

                model_version = str(metadata["model_version"])
                model_name = str(metadata["model_name"])

                explainer: CreditRiskShapExplainer | None = None
                try:
                    explainer = CreditRiskShapExplainer(
                        pipeline=pipeline,
                        model_name=model_name,
                        model_version=model_version,
                    )
                except Exception:
                    explainer = None

                global_shap_summary: dict[str, Any] | None = None
                global_shap_mtime: float | None = None
                if global_shap_path.is_file():
                    with open(global_shap_path, "r", encoding="utf-8") as f:
                        global_shap_summary = json.load(f)
                    global_shap_mtime = global_shap_path.stat().st_mtime

                self._bundle = LoadedModelBundle(
                    model_version=model_version,
                    model_name=model_name,
                    pipeline=pipeline,
                    calibrator=calibrator,
                    classification_threshold=float(metadata["classification_threshold"]),
                    calibration_applied=cal_applied,
                    features=list(schema_features),
                    metadata=metadata,
                    explainer=explainer,
                    global_shap_summary=global_shap_summary,
                    global_shap_path=global_shap_path,
                    global_shap_mtime=global_shap_mtime,
                )
                self._last_error = None
                return True
            except Exception as exc:
                self._bundle = None
                self._last_error = f"Failed to load model artifact from {model_dir.name}: {exc}"
                return False

    def unload(self) -> None:
        with self._lock:
            self._bundle = None
            self._last_error = "Model unloaded."

    def predict(self, feature_row: dict[str, Any]) -> dict[str, Any]:
        """Run validated inference using the loaded pipeline and optional calibrator."""
        bundle = self._bundle
        if bundle is None:
            raise RuntimeError(self._last_error or "Model artifact is not loaded.")

        df = pd.DataFrame([feature_row])
        validated = validate_feature_dataframe(df)

        raw_prob = float(bundle.pipeline.predict_proba(validated)[0, 1])
        if bundle.calibration_applied and bundle.calibrator is not None:
            prob = float(bundle.calibrator.predict(np.array([raw_prob]))[0])
        else:
            prob = raw_prob

        prob = float(np.clip(prob, 0.0, 1.0))
        prediction = int(prob >= bundle.classification_threshold)

        return {
            "defaultProbability": round(prob, 6),
            "prediction": prediction,
            "riskLabel": "high_risk" if prediction == 1 else "low_risk",
            "classificationThreshold": round(bundle.classification_threshold, 4),
            "modelName": bundle.model_name,
            "modelVersion": bundle.model_version,
            "modelStatus": "ready",
        }

    def explain_local(self, feature_row: dict[str, Any]) -> dict[str, Any]:
        """Generate exact local TreeSHAP contributions for one feature row."""
        bundle = self._bundle
        if bundle is None:
            raise RuntimeError(self._last_error or "Model artifact is not loaded.")
        if bundle.explainer is None:
            raise RuntimeError("SHAP explainer is unavailable for the loaded model.")

        return bundle.explainer.explain_local(
            feature_row=feature_row,
            classification_threshold=bundle.classification_threshold,
            calibrator=bundle.calibrator,
            calibration_applied=bundle.calibration_applied,
        )

    def get_global_explainability(self) -> dict[str, Any]:
        """Return precomputed global TreeSHAP summary (reloading automatically if file updated)."""
        bundle = self._bundle
        if bundle is None:
            raise RuntimeError(self._last_error or "Model artifact is not loaded.")

        if bundle.global_shap_path is not None and bundle.global_shap_path.is_file():
            current_mtime = bundle.global_shap_path.stat().st_mtime
            if bundle.global_shap_summary is None or bundle.global_shap_mtime != current_mtime:
                with open(bundle.global_shap_path, "r", encoding="utf-8") as f:
                    bundle.global_shap_summary = json.load(f)
                bundle.global_shap_mtime = current_mtime

        if bundle.global_shap_summary is not None:
            return bundle.global_shap_summary
        if bundle.explainer is None:
            raise RuntimeError("SHAP explainer is unavailable for the loaded model.")
        return bundle.explainer.get_booster_gain_fallback()


model_registry = ModelRegistry()
