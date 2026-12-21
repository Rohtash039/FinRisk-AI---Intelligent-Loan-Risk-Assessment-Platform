# FinRisk AI — Reporting & Compliance (Phase 7)

## Overview

FinRisk AI generates audit-ready compliance PDFs stored privately in MongoDB GridFS (`compliance_reports` bucket) and formula-injection-protected CSV exports derived solely from real persisted MongoDB records.

## Supported Reports & Exports

| Endpoint | Method | Type | Storage / Delivery |
| :--- | :--- | :--- | :--- |
| `/api/v1/reports/risk-assessment` | `POST` | Credit Risk Assessment PDF (`pdf-lib`) | Private GridFS (`RP-YYYY-XXXXXX`) |
| `/api/v1/reports/credit-memo` | `POST` | Structured Financial Credit Memo PDF | Private GridFS (`RP-YYYY-XXXXXX`) |
| `/api/v1/reports` | `GET` | Paginated report history metadata | MongoDB `reports` collection |
| `/api/v1/reports/:id/download` | `GET` | Authenticated binary PDF download | Streamed from private GridFS (`Cache-Control: no-store`, `nosniff`) |
| `/api/v1/reports/:id` | `DELETE` | Soft-delete metadata & purge GridFS file | Atomic cleanup |
| `/api/v1/reports/exports/assessments.csv` | `GET` | Risk assessment history CSV (max 1,000 rows) | Streamed response (no PII) |
| `/api/v1/reports/exports/applications.csv` | `GET` | Loan application summaries CSV (max 1,000 rows) | Streamed response (no email/phone/employer) |
| `/api/v1/reports/exports/portfolio.csv` | `GET` | Aggregated portfolio summary CSV | Real MongoDB aggregation pipelines |

## Compliance & Transparency Guarantees

- **Credit Risk Assessment PDF:** Contains FinRisk AI branding, Report ID, timestamp, `applicationId`, authorized loan/applicant snapshot, `modelName vModelVersion`, calibrated `defaultProbability`, `decisionThreshold`, full TreeSHAP table, risk-increasing & risk-reducing summaries, explicit **calibrated probability vs. uncalibrated TreeSHAP log-odds** note, and non-decision disclaimer.
- **Financial Credit Memo PDF:** Strictly separates:
  - **Section A — Model-Generated Risk Analysis** (persisted XGBoost + TreeSHAP output, or honest "none available" notice)
  - **Section B — Retrieved Financial Policy Evidence** (optional real Atlas `$vectorSearch` chunks with `KD-YYYY-XXXXXX`, page numbers, score, and excerpt — never fabricated)
  - **Section C — Analyst-Provided Notes**
  - **Section D — Governance & Non-Decision Disclaimer**
- **CSV Formula Injection Prevention:** `backend/src/services/reports/csvSanitizer.js` prefixes any cell starting with `=`, `+`, `-`, `@`, `\t`, or `\r` (ignoring leading whitespace) with `'` and applies RFC 4180 quoting.
- **Authorization:** Analysts access only their own reports and exports; admins follow existing cross-user RBAC rules. Cross-user access returns `404`.
- **Audit Trail:** `report.generated`, `report.downloaded`, `report.exported_csv`, and `report.deleted` recorded in `audit_logs`.
