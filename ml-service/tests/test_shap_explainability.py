"""Tests for SHAP TreeSHAP explainability endpoints and mathematical correctness."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.core.model_loader import model_registry
from app.main import app
from preprocessing.features import ALL_FEATURES

MODEL_V1_DIR = Path(__file__).resolve().parent.parent / "models" / "v1.0.0"


def _sample_payload(**overrides):
    base = {
        "applicationId": "FR-2026-SHAP-01",
        "requestedLoanAmount": 25000,
        "loanTermMonths": 60,
        "annualIncome": 52000,
        "debtToIncomeRatio": 31.5,
        "employmentYears": 2.0,
        "creditScore": 665,
        "creditHistoryYears": 5.0,
        "latePayments": 2,
        "loanPurpose": "business",
    }
    base.update(overrides)
    return base


def test_shap_endpoints_return_503_when_model_not_loaded():
    model_registry.unload()
    client = TestClient(app)

    g_res = client.get("/explainability/global")
    assert g_res.status_code == 503
    assert g_res.json()["detail"]["modelStatus"] == "not_loaded"

    l_res = client.post("/explainability/local", json=_sample_payload())
    assert l_res.status_code == 503
    assert l_res.json()["detail"]["modelStatus"] == "not_loaded"


@pytest.mark.skipif(not (MODEL_V1_DIR / "pipeline.joblib").is_file(), reason="v1.0.0 artifact not present")
def test_global_shap_on_real_xgboost_v1():
    assert model_registry.load_from_dir(MODEL_V1_DIR) is True
    client = TestClient(app)

    res = client.get("/explainability/global")
    assert res.status_code == 200
    body = res.json()

    assert body["modelVersion"] == "v1.0.0"
    assert body["modelName"] == "xgboost"
    assert body["method"] == "TreeSHAP"
    assert body["sampleSize"] == 5000

    names = {item["featureName"] for item in body["features"]}
    assert names == set(ALL_FEATURES)

    total_pct = sum(item["importancePct"] for item in body["features"])
    assert 99.5 <= total_pct <= 100.5

    # Sorted descending by meanAbsShap
    values = [item["meanAbsShap"] for item in body["features"]]
    assert values == sorted(values, reverse=True)


@pytest.mark.skipif(not (MODEL_V1_DIR / "pipeline.joblib").is_file(), reason="v1.0.0 artifact not present")
def test_local_shap_additivity_direction_and_consistency_with_predict():
    assert model_registry.load_from_dir(MODEL_V1_DIR) is True
    client = TestClient(app)

    payload = _sample_payload()
    pred_res = client.post("/predict", json=payload)
    exp_res = client.post("/explainability/local", json=payload)

    assert pred_res.status_code == 200
    assert exp_res.status_code == 200

    pred = pred_res.json()
    exp = exp_res.json()

    # Exact consistency between /predict and /explainability/local
    assert exp["defaultProbability"] == pred["defaultProbability"]
    assert exp["prediction"] == pred["prediction"]
    assert exp["modelVersion"] == pred["modelVersion"]
    assert exp["calibrationApplied"] is True
    assert "Isotonic Regression" in exp["calibrationNote"]

    # Exact mathematical TreeSHAP additivity in log-odds space
    contrib_names = {c["featureName"] for c in exp["contributions"]}
    assert contrib_names == set(ALL_FEATURES)
    assert exp["additivityError"] < 1e-4
    assert abs((exp["baseValue"] + exp["shapSum"]) - exp["uncalibratedMargin"]) < 1e-3

    # Verify direction labeling strictly matches sign
    for item in exp["contributions"]:
        if item["shapValue"] >= 0:
            assert item["direction"] == "increases_risk"
        else:
            assert item["direction"] == "decreases_risk"

    # Strong borrower should have lower default probability than high-risk borrower
    strong_res = client.post(
        "/explainability/local",
        json=_sample_payload(
            requestedLoanAmount=10000,
            loanTermMonths=36,
            annualIncome=145000,
            debtToIncomeRatio=8.0,
            employmentYears=10,
            creditScore=800,
            creditHistoryYears=20,
            latePayments=0,
            loanPurpose="vehicle",
        ),
    )
    assert strong_res.status_code == 200
    assert strong_res.json()["defaultProbability"] < exp["defaultProbability"]


@pytest.mark.skipif(not (MODEL_V1_DIR / "pipeline.joblib").is_file(), reason="v1.0.0 artifact not present")
def test_local_shap_rejects_invalid_and_leakage_fields():
    assert model_registry.load_from_dir(MODEL_V1_DIR) is True
    client = TestClient(app)

    bad_score = client.post("/explainability/local", json=_sample_payload(creditScore=100))
    assert bad_score.status_code == 422

    leakage_field = client.post("/explainability/local", json=_sample_payload(recoveries=1000))
    assert leakage_field.status_code == 422
