"""Unit & integration tests for the FinRisk AI ML pipeline and FastAPI prediction API.

Uses small controlled in-memory / tmp_path fixtures — completely isolated from
the real LendingClub training dataset and production model artifacts.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app.core.model_loader import model_registry
from app.main import app
from preprocessing.dataset import (
    chronological_split,
    load_lendingclub_resolved,
    map_target,
)
from preprocessing.features import (
    ALL_FEATURES,
    LEAKAGE_COLUMNS,
    build_preprocessor,
    map_lendingclub_features,
    validate_feature_dataframe,
)
from training.train import train_and_evaluate


def _make_raw_lendingclub_csv(path: Path, n_rows: int = 180) -> Path:
    rng = np.random.default_rng(42)
    months = ["Jan-2015", "Apr-2015", "Jul-2015", "Oct-2015", "Jan-2016", "Apr-2016", "Jul-2016", "Oct-2016", "Jan-2017", "Apr-2017"]
    purposes = ["debt_consolidation", "credit_card", "small_business", "home_improvement", "car", "other"]
    emp_vals = ["< 1 year", "2 years", "5 years", "10+ years", None]

    rows = []
    for i in range(n_rows):
        fico = int(rng.integers(610, 810))
        dti = float(round(rng.uniform(4.0, 38.0), 2))
        risk_signal = (dti - 20.0) * 0.08 - (fico - 700) * 0.015
        prob_default = 1.0 / (1.0 + np.exp(-risk_signal))
        outcome = "Charged Off" if rng.random() < prob_default else "Fully Paid"

        # Inject a few non-resolved rows that MUST be excluded
        if i % 15 == 0:
            outcome = "Current"
        elif i % 29 == 0:
            outcome = "Late (31-120 days)"

        rows.append(
            {
                "loan_amnt": float(rng.integers(2000, 35000)),
                "term": " 36 months" if i % 3 else " 60 months",
                "annual_inc": float(rng.integers(32000, 160000)) if i % 20 else np.nan,
                "dti": dti if i % 25 else np.nan,
                "emp_length": emp_vals[i % len(emp_vals)],
                "fico_range_low": fico,
                "fico_range_high": fico + 4,
                "earliest_cr_line": "Jan-2006",
                "issue_d": months[i % len(months)],
                "delinq_2yrs": int(rng.integers(0, 4)),
                "purpose": purposes[i % len(purposes)],
                "loan_status": outcome,
                "recoveries": 999.0 if outcome == "Charged Off" else 0.0,  # leakage column
                "total_pymnt": 5000.0,  # leakage column
            }
        )

    df = pd.DataFrame(rows)
    df.to_csv(path, index=False)
    return path


def _valid_prediction_payload(**overrides):
    base = {
        "applicationId": "FR-2026-000001",
        "requestedLoanAmount": 20000,
        "loanTermMonths": 36,
        "annualIncome": 85000,
        "debtToIncomeRatio": 19.5,
        "employmentYears": 5.0,
        "creditScore": 720,
        "creditHistoryYears": 9.0,
        "latePayments": 0,
        "loanPurpose": "business",
    }
    base.update(overrides)
    return base


def test_target_mapping_excludes_unresolved_outcomes():
    statuses = pd.Series(
        [
            "Fully Paid",
            "Charged Off",
            "Current",
            "In Grace Period",
            "Late (31-120 days)",
            "Default",
            None,
        ]
    )
    mapped = map_target(statuses)
    assert mapped.iloc[0] == 0
    assert mapped.iloc[1] == 1
    assert mapped.iloc[2:].isna().all()


def test_dataset_loading_and_leakage_exclusion(tmp_path: Path):
    csv_path = _make_raw_lendingclub_csv(tmp_path / "fixture.csv", n_rows=120)
    X, y, dates, summary = load_lendingclub_resolved(csv_path)

    assert list(X.columns) == ALL_FEATURES
    assert set(y.unique()).issubset({0, 1})
    assert len(X) == len(y) == len(dates)
    assert summary["resolved_rows_final"] < 120  # non-resolved rows excluded
    for col in LEAKAGE_COLUMNS:
        assert col not in X.columns


def test_feature_schema_validation_blocks_missing_and_leakage():
    good_df = pd.DataFrame(
        [
            {
                "loan_amount": 15000,
                "loan_term_months": 36,
                "annual_income": 70000,
                "debt_to_income_ratio": 18.0,
                "employment_years": 4,
                "credit_score": 710,
                "credit_history_years": 8.0,
                "delinquencies_2yrs": 0,
                "loan_purpose": "personal",
            }
        ]
    )
    validated = validate_feature_dataframe(good_df)
    assert list(validated.columns) == ALL_FEATURES

    with pytest.raises(ValueError, match="missing columns"):
        validate_feature_dataframe(good_df.drop(columns=["credit_score"]))

    leaky_df = good_df.copy()
    leaky_df["recoveries"] = 500.0
    with pytest.raises(ValueError, match="Leakage guard"):
        validate_feature_dataframe(leaky_df)


def test_preprocessing_missing_value_imputation_and_consistency():
    df = pd.DataFrame(
        [
            {
                "loan_amnt": 10000,
                "term": " 36 months",
                "annual_inc": 60000,
                "dti": 15.0,
                "emp_length": "10+ years",
                "fico_range_low": 700,
                "fico_range_high": 704,
                "earliest_cr_line": "Jan-2010",
                "issue_d": "Jan-2016",
                "delinq_2yrs": 0,
                "purpose": "debt_consolidation",
            },
            {
                "loan_amnt": 25000,
                "term": " 60 months",
                "annual_inc": np.nan,
                "dti": np.nan,
                "emp_length": None,
                "fico_range_low": 660,
                "fico_range_high": 664,
                "earliest_cr_line": "Jan-2012",
                "issue_d": "Jun-2016",
                "delinq_2yrs": np.nan,
                "purpose": "unknown_category",
            },
        ]
    )
    mapped = map_lendingclub_features(df)
    assert mapped["employment_years"].iloc[0] == 10.0
    assert mapped["loan_purpose"].iloc[0] == "personal"
    assert mapped["loan_purpose"].iloc[1] == "other"

    preprocessor = build_preprocessor(scale_numeric=True)
    transformed = preprocessor.fit_transform(mapped)
    assert not np.isnan(transformed).any()
    transformed_again = preprocessor.transform(mapped)
    np.testing.assert_allclose(transformed, transformed_again)


def test_chronological_split_prevents_temporal_leakage(tmp_path: Path):
    csv_path = _make_raw_lendingclub_csv(tmp_path / "fixture.csv", n_rows=200)
    X, y, dates, _ = load_lendingclub_resolved(csv_path)
    split = chronological_split(X, y, dates, train_ratio=0.7, val_ratio=0.15)

    assert split["d_train"].max() < split["d_val"].min()
    assert split["d_val"].max() < split["d_test"].min()
    assert len(split["X_train"]) + len(split["X_val"]) + len(split["X_test"]) == len(X)


def test_training_serialization_and_prediction_api(tmp_path: Path):
    csv_path = _make_raw_lendingclub_csv(tmp_path / "fixture.csv", n_rows=240)
    models_dir = tmp_path / "models"
    eval_dir = tmp_path / "eval"

    metadata = train_and_evaluate(
        dataset_path=str(csv_path),
        version="v0.0.1-test",
        output_models_dir=models_dir,
        output_eval_dir=eval_dir,
    )

    version_dir = models_dir / "v0.0.1-test"
    assert (version_dir / "pipeline.joblib").is_file()
    assert (version_dir / "feature_schema.json").is_file()
    assert (version_dir / "metadata.json").is_file()
    assert (version_dir / "evaluation_metrics.json").is_file()
    assert (version_dir / "training_config.json").is_file()
    assert (eval_dir / "model_comparison_roc_pr.png").is_file()

    # Load into registry and ensure versioned metadata matches
    assert model_registry.load_from_dir(version_dir) is True
    assert model_registry.bundle.model_version == metadata["model_version"]

    # Refuse accidental silent overwrite without overwrite=True
    with pytest.raises(FileExistsError):
        train_and_evaluate(
            dataset_path=str(csv_path),
            version="v0.0.1-test",
            output_models_dir=models_dir,
            output_eval_dir=eval_dir,
        )

    client = TestClient(app)

    # Readiness check passes when loaded
    ready_res = client.get("/ready")
    assert ready_res.status_code == 200
    assert ready_res.json()["ready"] is True

    # Valid prediction returns probability strictly in [0, 1] and schema fields
    pred_res = client.post("/predict", json=_valid_prediction_payload())
    assert pred_res.status_code == 200
    body = pred_res.json()
    assert 0.0 <= body["defaultProbability"] <= 1.0
    assert body["prediction"] in (0, 1)
    assert body["riskLabel"] in ("low_risk", "high_risk")
    assert body["modelVersion"] == "v0.0.1-test"
    assert body["modelStatus"] == "ready"

    # Derived DTI payload (matching LoanApplication monthlyIncome + monthlyDebtPayment) works
    derived_res = client.post(
        "/predict",
        json=_valid_prediction_payload(
            debtToIncomeRatio=None,
            monthlyIncome=8000,
            monthlyDebtPayment=1600,
        ),
    )
    assert derived_res.status_code == 200
    assert 0.0 <= derived_res.json()["defaultProbability"] <= 1.0

    # Invalid input rejected by Pydantic (creditScore > 850)
    bad_res = client.post("/predict", json=_valid_prediction_payload(creditScore=999))
    assert bad_res.status_code == 422

    # Extra unknown/leakage fields forbidden by Pydantic
    extra_res = client.post("/predict", json=_valid_prediction_payload(recoveries=500))
    assert extra_res.status_code == 422


def test_predict_and_ready_return_503_when_model_artifact_missing():
    model_registry.unload()
    client = TestClient(app)

    ready_res = client.get("/ready")
    assert ready_res.status_code == 503
    assert ready_res.json()["ready"] is False

    pred_res = client.post("/predict", json=_valid_prediction_payload())
    assert pred_res.status_code == 503
    assert pred_res.json()["detail"]["modelStatus"] == "not_loaded"
