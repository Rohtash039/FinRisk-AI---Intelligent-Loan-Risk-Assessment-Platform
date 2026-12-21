# FinRisk AI — Feature Compatibility & Mapping Specification

This document explicitly maps between the **LendingClub historical dataset** and the MongoDB **`LoanApplication`** schema (`backend/src/models/LoanApplication.js`). Similar-sounding fields are **not** assumed equivalent without verification.

---

## 1. Common Feature Set (`schema_version = 1.0.0`)

| Model Feature | LendingClub Source | FinRisk `LoanApplication` Field | Compatibility | Notes & Caveats |
| :--- | :--- | :--- | :--- | :--- |
| `loan_amount` | `loan_amnt` | `loan.requestedLoanAmount` | **Exact** | Gross requested principal in USD (`> 0`). |
| `loan_term_months` | `term` (parsed integer) | `loan.loanTermMonths` | **Exact** | LendingClub only contains `36` and `60` months; FinRisk allows `6–360`. |
| `annual_income` | `annual_inc` | `financial.annualIncome` | **Exact** | Gross annual income in USD. |
| `debt_to_income_ratio` | `dti` | Derived: `(monthlyDebtPayment / monthlyIncome) * 100` | **Comparable** | **Caveat:** LendingClub `dti` excludes mortgage and requested loan payment. Values outside `[0, 100]` are treated as missing. |
| `employment_years` | `emp_length` (parsed) | `employment.employmentYears` | **Comparable** | **Caveat:** Top-coded at `10.0` years (`"10+ years"`); `"< 1 year"` mapped to `0.5`. |
| `credit_score` | `(fico_range_low + fico_range_high) / 2` | `credit.creditScore` | **Comparable** | Midpoint of 4-point FICO band (LendingClub accepted loans span `627.0–847.5`). |
| `credit_history_years` | `(issue_d - earliest_cr_line) / 365.25` | `credit.creditHistoryYears` | **Exact** | Computed strictly at origination date — zero temporal leakage. |
| `delinquencies_2yrs` | `delinq_2yrs` | `credit.latePayments` | **Partial proxy** | **Caveat:** LendingClub counts 30+ DPD events in the **past 2 years**, whereas `LoanApplication.latePayments` is currently untimed. Phase 4+ schema update should add a dedicated 2-year window label/field. |
| `loan_purpose` | `purpose` (mapped) | `loan.loanPurpose` | **Direct mapping** | Mapped deterministically via table below. |

---

## 2. Categorical Mapping (`purpose` → `loan_purpose`)

| LendingClub `purpose` | FinRisk `loan_purpose` |
| :--- | :--- |
| `debt_consolidation`, `credit_card`, `major_purchase`, `medical`, `vacation`, `moving`, `wedding` | `personal` |
| `home_improvement`, `house`, `renewable_energy` | `home` |
| `car` | `vehicle` |
| `educational` | `education` |
| `small_business` | `business` |
| `other` (and unseen values) | `other` |

Resolved portfolio distribution by mapped `loan_purpose`:

| `loan_purpose` | Resolved Loans | Portfolio Share | Historical Default Rate |
| :--- | ---: | ---: | ---: |
| `personal` | `1,141,418` | `84.84%` | `19.98%` |
| `home` | `95,690` | `7.11%` | `18.09%` |
| `other` | `77,875` | `5.79%` | `21.04%` |
| `business` | `15,416` | `1.15%` | `29.71%` |
| `vehicle` | `14,585` | `1.08%` | `14.68%` |
| `education` | `326` | `0.02%` | `17.18%` |

---

## 3. Fields Intentionally Excluded from Model v1

| FinRisk Field | Why Excluded | Recommended Future Schema Alignment |
| :--- | :--- | :--- |
| `financial.existingDebt` | LendingClub `revol_bal` covers revolving credit only (excludes mortgages, auto, and student loans). `tot_cur_bal` is heavily missing prior to 2012. | Add optional `revolvingBalance` to `LoanApplication` if aligning with newer (2013+) LendingClub vintages. |
| `credit.previousDefaults` | LendingClub provides `pub_rec` (liens, judgments, bankruptcies combined) and `pub_rec_bankruptcies`, not an exact lifetime loan default count. | Add `publicRecords` / `bankruptcies` fields rather than equating them to loan defaults. |
| `employment.employmentType` | LendingClub accepted loans do not expose a matching `salaried`/`self_employed`/`business_owner`/`unemployed` enum. | Retain for underwriting display; do not impute from `emp_title`. |
| `applicant.*`, `employerName` | Contact PII — excluded from ML feature extraction for privacy and governance. | Never pass PII to `/predict`. |

---

## 4. Training ↔ Inference Parity

- Preprocessing is built exclusively via `preprocessing.features.build_preprocessor()` and saved inside `models/<version>/pipeline.joblib`.
- `app/core/model_loader.py` verifies `feature_schema.json["all_features"] == ALL_FEATURES` on startup and refuses to load mismatched artifacts.
- `POST /predict` uses `CreditRiskPredictionRequest` with `extra="forbid"` to reject unknown or leakage-prone fields (`int_rate`, `recoveries`, `loan_status`, etc.).
