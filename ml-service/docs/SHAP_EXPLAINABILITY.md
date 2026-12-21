# FinRisk AI — SHAP Explainability Documentation (`v1.0.0`)

## 1. Overview

Phase 4 integrates **`shap.TreeExplainer`** (`shap 0.54.1`) directly with the existing trained **XGBoost `v1.0.0`** pipeline (`ml-service/models/v1.0.0/pipeline.joblib`) without retraining or modifying Phase 3 model artifacts or evaluation metrics.

- **Module:** `ml-service/explainability/shap_explainer.py`
- **Global summary generator:** `ml-service/explainability/generate_global_shap.py`
- **FastAPI endpoints:** `GET /explainability/global`, `POST /explainability/local`
- **Cached global artifact:** `ml-service/models/v1.0.0/global_shap.json` (`5,000` held-out LendingClub test loans, `seed=42`)

---

## 2. Exact Calibration vs. SHAP Space Distinction

The final API `defaultProbability` passes through two stages:
1. **XGBoost booster margin (`log_odds_uncalibrated_xgboost`)** — trained with `scale_pos_weight = 4.3603`.
2. **Isotonic Regression calibration (`calibrator.joblib`)** — monotonic piecewise function mapping uncalibrated sigmoid probability to empirical default probability.

**TreeSHAP explains Stage 1 (the uncalibrated XGBoost log-odds margin).** Because Isotonic Regression is non-additive, every local response explicitly reports:
- `baseValue`: TreeSHAP expected value in log-odds space (`0.001883` for `v1.0.0`)
- `shapSum`: Sum of all canonical feature contributions
- `uncalibratedMargin`: Exact model margin (`baseValue + shapSum`, verified error `< 1e-6`)
- `uncalibratedProbability`: `sigmoid(uncalibratedMargin)`
- `defaultProbability`: Final Isotonic-calibrated probability used with `classificationThreshold` (`0.2252`)
- `calibrationNote`: Plain-English explanation surfaced in the UI

---

## 3. Categorical Aggregation & Feature Parity

The fitted `ColumnTransformer` produces **14 encoded columns** (`8` numeric + `6` OneHotEncoded `loan_purpose` dummies). By SHAP additivity, the 6 dummy contributions for `loan_purpose` are summed back into a single human-readable `loan_purpose` entry (`9` total canonical features), preserving exact mathematical additivity.

### SHAP 0.54 Lazy-Init Fix
During Phase 4 verification, `shap 0.54.1`'s `TreeExplainer.expected_value` returned a stale placeholder (`1.14e-05`) prior to the first `shap_values()` call, populating the exact XGBoost `base_score` (`0.001883`) lazily during `shap_values()`. `CreditRiskShapExplainer` reads `expected_value` immediately *after* `_compute_shap_matrix()`, reducing verified additivity error from `0.00187` to **`1.7e-7`**.

---

## 4. Global Feature Importance (`xgboost v1.0.0`, `n = 5,000` Test Loans)

| Rank | Feature | Display Name | Mean `\|SHAP\|` | Importance Share |
| :---: | :--- | :--- | ---: | ---: |
| 1 | `loan_term_months` | Loan Term (Months) | `0.4070` | `28.10%` |
| 2 | `credit_score` | Credit Score | `0.3580` | `24.72%` |
| 3 | `annual_income` | Annual Income | `0.1794` | `12.38%` |
| 4 | `debt_to_income_ratio` | Debt-to-Income Ratio | `0.1685` | `11.64%` |
| 5 | `loan_amount` | Requested Loan Amount | `0.1359` | `9.38%` |
| 6 | `credit_history_years` | Credit History Length (Years) | `0.0817` | `5.64%` |
| 7 | `loan_purpose` | Loan Purpose | `0.0570` | `3.93%` |
| 8 | `employment_years` | Employment Duration (Years) | `0.0481` | `3.32%` |
| 9 | `delinquencies_2yrs` | Recent Delinquencies (2 yrs) | `0.0128` | `0.89%` |

*(If `global_shap.json` is absent for a future model version, `GET /explainability/global` explicitly falls back to native XGBoost split `gain` and declares `method: "xgboost_gain_fallback"`.)*

---

## 5. Regenerating Global SHAP Summary

```powershell
cd a:\ML\FintechAI\ml-service
.\.venv\Scripts\Activate.ps1
python -m explainability.generate_global_shap --version v1.0.0 --sample-size 5000
```
