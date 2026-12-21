# FinRisk AI — Phase 4 Integration & Testing Report

**Date:** 2026-12-19  
**Model Artifact Verified:** `xgboost v1.0.0` (unchanged from Phase 3; no retraining performed)

---

## 1. Automated Test Results

### Python ML & SHAP Suite (`pytest -v` in `ml-service/`)
- **Result:** **`11 passed, 0 failed`** (`7.87s`, 2 minor upstream deprecation warnings from `sklearn` `C` param and `starlette.testclient` `httpx2`)
- **Covered tests:**
  - Phase 3: target mapping, dataset loading & leakage exclusion, feature schema validation, missing-value imputation & consistency, chronological split, training/serialization/overwrite protection + `/predict` + 422 errors, missing-artifact `503`.
  - Phase 4: `/explainability/global` and `/explainability/local` return `503` when model unloaded; real `xgboost v1.0.0` global TreeSHAP (`n = 5,000`, `importancePct` sums to `100%`, sorted descending); local TreeSHAP exact additivity (`error < 1e-4`), direction sign matching, calibration transparency note, exact consistency with `/predict`; rejection of invalid credit score & forbidden leakage field (`422`).

### Node.js Backend Suite (`npm --prefix backend test`)
- **Result:** **`36 passed, 0 failed, 0 warnings`** (`9.28s`) across 3 isolated MongoDB Atlas test databases (`finrisk_ai_test_phase2b`, `finrisk_ai_test_phase2c`, `finrisk_ai_test_phase4`, all auto-dropped on teardown):
  - Phase 2B Auth & RBAC: `14/14` passed
  - Phase 2C Loan Applications & Dashboard: `15/15` passed
  - Phase 4 Risk Assessments & ML Client: `7/7` passed
    - Non-PII payload verification (zero `fullName`, `email`, `phoneNumber`, `employerName` sent to ML service)
    - Derived DTI calculation `(monthlyDebtPayment / monthlyIncome) * 100`
    - Immutable versioned assessment history (`assessmentNumber: 1, 2`)
    - Live dashboard `highRiskApplications` computed from persisted assessments
    - Analyst ownership (`404` cross-user) & Admin cross-user access (`200`)
    - Proxied global explainability (`200`)
    - Withdrawn application (`400`) & zero monthly income (`400`) rejection
    - Error handling: model-not-ready (`503`), invalid response (`502`), model version mismatch (`502`), timeout (`504`), with zero partial/bogus records saved
    - `AuditLog` persistence (`assessment.created`)

### Frontend Production Build (`npm --prefix frontend run build`)
- **Result:** **Passed** (`✓ built in 7.44s`, 2,103 modules transformed; existing non-blocking >500 kB chunk advisory from Recharts/React).

---

## 2. Live End-to-End Verification (Real Express + MongoDB Atlas + FastAPI XGBoost `v1.0.0` + TreeSHAP)

Executed on ephemeral ports (`Express :5057`, `FastAPI :8012`, isolated DB `finrisk_ai_test_phase4_e2e`, dropped cleanly after check):

1. `POST /api/v1/auth/register` → **`201 Created`** (HTTP-only cookie issued)
2. `POST /api/v1/applications` → **`201 Created`** (`FR-2026-000001`)
3. `POST /api/v1/applications/:id/assessments` → Express called FastAPI `POST /predict` (`200`) & `POST /explainability/local` (`200`) → MongoDB `RiskAssessment` saved → **`201 Created`**
   - `assessmentNumber: 1`, `model: "xgboost"`, `version: "v1.0.0"`
   - `defaultProbability: 0.75`, `riskLabel: "high_risk"`, `threshold: 0.2252`
   - `baseValue: 0.001883`, **`additivityError: 0.00000017` (`1.7e-7`)**
   - `topIncreasing`: `["loan_term_months: +0.641756", "loan_purpose: +0.377698"]`
   - `topDecreasing`: `["employment_years: -0.028768"]`
4. `GET /api/v1/assessments/explainability/global` → **`200 OK`** (`method=TreeSHAP`, `sampleSize=5000`, `baseValue=0.001883`, top feature `loan_term_months`)
5. `GET /api/v1/dashboard/overview` → **`200 OK`** (`highRiskApplications=1`, `available=true`)
6. `E2E_TEST_DB_DROPPED=OK`

---

## 3. Bug Caught & Fixed During Testing

- **`shap 0.54.1` lazy `expected_value` initialization:** Reading `TreeExplainer.expected_value` immediately after construction returned a stale `1.14e-05` placeholder rather than the true XGBoost `base_score` (`0.001883`). Reading `expected_value` after `shap_values()` resolved the discrepancy, dropping `additivityError` from `0.00187` to **`1.7e-7`**. `global_shap.json` was regenerated with the exact base value.

---

## 4. Checks Not Executed

- **Interactive browser visual check:** Not driven in a live headless/desktop Chrome session during this turn; frontend components and routes were verified via Vite production build and backend API contract tests.
