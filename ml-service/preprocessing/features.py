"""Feature schema definitions, LendingClub-to-FinRisk mapping, and sklearn preprocessors.

IMPORTANT:
The exact same feature names, types, categories, and derivation logic defined here
are used identically during training, validation, testing, and FastAPI inference.
Contact PII (name, email, phone, employer) and protected characteristics are
strictly excluded from the model feature set.
"""

from __future__ import annotations

import re
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.impute import SimpleImputer
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

# ---------------------------------------------------------------------------
# Canonical Common Feature Schema (v1 — LendingClub ↔ FinRisk LoanApplication)
# ---------------------------------------------------------------------------

NUMERIC_FEATURES: list[str] = [
    "loan_amount",
    "loan_term_months",
    "annual_income",
    "debt_to_income_ratio",
    "employment_years",
    "credit_score",
    "credit_history_years",
    "delinquencies_2yrs",
]

CATEGORICAL_FEATURES: list[str] = [
    "loan_purpose",
]

ALL_FEATURES: list[str] = NUMERIC_FEATURES + CATEGORICAL_FEATURES

ALLOWED_LOAN_PURPOSES: list[str] = [
    "personal",
    "home",
    "vehicle",
    "education",
    "business",
    "other",
]

# Explicit, auditable mapping from LendingClub `purpose` values to FinRisk `loanPurpose`
LENDINGCLUB_PURPOSE_MAP: dict[str, str] = {
    "debt_consolidation": "personal",
    "credit_card": "personal",
    "major_purchase": "personal",
    "medical": "personal",
    "vacation": "personal",
    "moving": "personal",
    "wedding": "personal",
    "home_improvement": "home",
    "house": "home",
    "renewable_energy": "home",
    "car": "vehicle",
    "educational": "education",
    "small_business": "business",
    "other": "other",
}

# Raw LendingClub columns required to build the common feature set + target + split date
REQUIRED_RAW_COLUMNS: list[str] = [
    "loan_amnt",
    "term",
    "annual_inc",
    "dti",
    "emp_length",
    "fico_range_low",
    "fico_range_high",
    "earliest_cr_line",
    "issue_d",
    "delinq_2yrs",
    "purpose",
    "loan_status",
]

# Explicit post-origination & non-applicant-time leakage columns (never allowed as features)
LEAKAGE_COLUMNS: list[str] = [
    "loan_status",
    "out_prncp",
    "out_prncp_inv",
    "total_pymnt",
    "total_pymnt_inv",
    "total_rec_prncp",
    "total_rec_int",
    "total_rec_late_fee",
    "recoveries",
    "collection_recovery_fee",
    "last_pymnt_d",
    "last_pymnt_amnt",
    "next_pymnt_d",
    "last_credit_pull_d",
    "last_fico_range_high",
    "last_fico_range_low",
    "hardship_flag",
    "hardship_type",
    "hardship_reason",
    "hardship_status",
    "hardship_amount",
    "hardship_dpd",
    "hardship_loan_status",
    "hardship_payoff_balance_amount",
    "hardship_last_payment_amount",
    "debt_settlement_flag",
    "debt_settlement_flag_date",
    "settlement_status",
    "settlement_date",
    "settlement_amount",
    "settlement_percentage",
    "settlement_term",
    "funded_amnt",
    "funded_amnt_inv",
    "int_rate",
    "installment",
    "grade",
    "sub_grade",
]

FEATURE_SCHEMA_VERSION = "1.0.0"


def parse_term_months(series: pd.Series) -> pd.Series:
    """Parse LendingClub term strings such as ' 36 months' into numeric months."""
    extracted = series.astype(str).str.extract(r"(\d+)", expand=False)
    return pd.to_numeric(extracted, errors="coerce")


def parse_employment_years(series: pd.Series) -> pd.Series:
    """Parse LendingClub emp_length strings into numeric years.

    Mapping:
    - '< 1 year'  -> 0.5
    - '1 year'    -> 1.0 ... '9 years' -> 9.0
    - '10+ years' -> 10.0 (documented top-coding limitation in LendingClub)
    - missing/n/a -> NaN (handled via training-only median imputer)
    """
    def _parse_single(value: object) -> float:
        if value is None or (isinstance(value, float) and np.isnan(value)):
            return np.nan
        text = str(value).strip().lower()
        if not text or text in {"nan", "n/a", "none"}:
            return np.nan
        if "< 1" in text or "<1" in text:
            return 0.5
        if "10+" in text:
            return 10.0
        match = re.search(r"(\d+(?:\.\d+)?)", text)
        return float(match.group(1)) if match else np.nan

    return series.map(_parse_single).astype(float)


def parse_lendingclub_date(series: pd.Series) -> pd.Series:
    """Parse LendingClub '%b-%Y' dates (e.g., 'Dec-2015') into pandas timestamps."""
    return pd.to_datetime(series, format="%b-%Y", errors="coerce")


def map_lendingclub_features(df: pd.DataFrame) -> pd.DataFrame:
    """Transform raw LendingClub columns into the canonical FinRisk v1 feature frame.

    Checks for missing required columns and never accesses any leakage column.
    """
    missing_cols = [c for c in REQUIRED_RAW_COLUMNS if c != "loan_status" and c not in df.columns]
    if missing_cols:
        raise ValueError(f"Missing required LendingClub columns: {missing_cols}")

    issue_dates = parse_lendingclub_date(df["issue_d"])
    earliest_cr_dates = parse_lendingclub_date(df["earliest_cr_line"])

    credit_history_days = (issue_dates - earliest_cr_dates).dt.days
    credit_history_years = (credit_history_days / 365.25).clip(lower=0.0, upper=80.0)

    fico_low = pd.to_numeric(df["fico_range_low"], errors="coerce")
    fico_high = pd.to_numeric(df["fico_range_high"], errors="coerce")
    credit_score = ((fico_low + fico_high) / 2.0).clip(lower=300.0, upper=850.0)

    dti = pd.to_numeric(df["dti"], errors="coerce")
    # Guard against corrupt negative or extreme sentinel DTI values (> 100%)
    dti = dti.where((dti >= 0.0) & (dti <= 100.0), np.nan)

    annual_income = pd.to_numeric(df["annual_inc"], errors="coerce")
    annual_income = annual_income.where(annual_income >= 0.0, np.nan)

    loan_amount = pd.to_numeric(df["loan_amnt"], errors="coerce")
    loan_amount = loan_amount.where(loan_amount > 0.0, np.nan)

    delinq_2yrs = pd.to_numeric(df["delinq_2yrs"], errors="coerce")
    delinq_2yrs = delinq_2yrs.where(delinq_2yrs >= 0.0, np.nan)

    purpose_raw = df["purpose"].astype(str).str.strip().str.lower()
    loan_purpose = purpose_raw.map(LENDINGCLUB_PURPOSE_MAP).fillna("other")

    features = pd.DataFrame(
        {
            "loan_amount": loan_amount,
            "loan_term_months": parse_term_months(df["term"]),
            "annual_income": annual_income,
            "debt_to_income_ratio": dti,
            "employment_years": parse_employment_years(df["emp_length"]),
            "credit_score": credit_score,
            "credit_history_years": credit_history_years,
            "delinquencies_2yrs": delinq_2yrs,
            "loan_purpose": loan_purpose,
        },
        index=df.index,
    )

    return features


def validate_feature_dataframe(df: pd.DataFrame) -> pd.DataFrame:
    """Validate that an inference or training dataframe matches the canonical feature schema."""
    missing = [col for col in ALL_FEATURES if col not in df.columns]
    if missing:
        raise ValueError(f"Feature schema mismatch — missing columns: {missing}")

    forbidden = [col for col in LEAKAGE_COLUMNS if col in df.columns]
    if forbidden:
        raise ValueError(f"Leakage guard triggered — forbidden columns present: {forbidden}")

    ordered = df[ALL_FEATURES].copy()
    for col in NUMERIC_FEATURES:
        ordered[col] = pd.to_numeric(ordered[col], errors="coerce")

    ordered["loan_purpose"] = (
        ordered["loan_purpose"]
        .astype(str)
        .str.strip()
        .str.lower()
        .where(lambda s: s.isin(ALLOWED_LOAN_PURPOSES), "other")
    )
    return ordered


def build_preprocessor(scale_numeric: bool = True) -> ColumnTransformer:
    """Build an unfitted scikit-learn ColumnTransformer.

    Always fit ONLY on the training split to prevent data leakage.
    """
    num_steps: list[tuple[str, object]] = [
        ("imputer", SimpleImputer(strategy="median")),
    ]
    if scale_numeric:
        num_steps.append(("scaler", StandardScaler()))

    numeric_pipeline = Pipeline(steps=num_steps)

    categorical_pipeline = Pipeline(
        steps=[
            ("imputer", SimpleImputer(strategy="most_frequent")),
            (
                "encoder",
                OneHotEncoder(
                    categories=[ALLOWED_LOAN_PURPOSES],
                    handle_unknown="ignore",
                    sparse_output=False,
                ),
            ),
        ]
    )

    return ColumnTransformer(
        transformers=[
            ("num", numeric_pipeline, NUMERIC_FEATURES),
            ("cat", categorical_pipeline, CATEGORICAL_FEATURES),
        ],
        remainder="drop",
    )


def get_feature_schema_dict() -> dict[str, object]:
    """Return serializable metadata describing the exact canonical feature schema."""
    return {
        "schema_version": FEATURE_SCHEMA_VERSION,
        "numeric_features": NUMERIC_FEATURES,
        "categorical_features": CATEGORICAL_FEATURES,
        "all_features": ALL_FEATURES,
        "allowed_loan_purposes": ALLOWED_LOAN_PURPOSES,
        "lendingclub_purpose_map": LENDINGCLUB_PURPOSE_MAP,
        "excluded_common_fields": {
            "existingDebt": "LendingClub revol_bal excludes mortgage/installment debt; tot_cur_bal has heavy missingness pre-2012.",
            "previousDefaults": "LendingClub lacks an exact lifetime loan default count (pub_rec includes liens/judgments/bankruptcies).",
        },
        "caveats": {
            "employment_years": "Top-coded at 10.0 years in LendingClub ('10+ years').",
            "debt_to_income_ratio": "LendingClub DTI excludes mortgage and the requested loan payment.",
            "credit_score": "Midpoint of fico_range_low and fico_range_high.",
            "delinquencies_2yrs": "Mapped from delinq_2yrs (30+ DPD in past 2 years); backend LoanApplication.latePayments should align to a 2-year window.",
        },
    }
