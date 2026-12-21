# FinRisk AI — Backend API Documentation (`/api/v1`)

All endpoints return JSON and use centralized error handling:
```json
{ "success": false, "error": { "message": "...", "statusCode": 400, "details": {} } }
```

Authentication uses an HTTP-only signed JWT cookie (`finrisk_auth`, `SameSite=Lax`, `Secure` in production).

---

## 1. Health

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/health` | Public | Reports live MongoDB `readyState` (`200` connected, `503` disconnected). |

---

## 2. Authentication & User Management

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/auth/register` | Public (rate limited) | Creates an `analyst` account (role escalation blocked), sets HTTP-only cookie. |
| `POST` | `/api/v1/auth/login` | Public (rate limited) | Authenticates credentials (generic `401` on failure), rejects inactive users (`403`), sets cookie. |
| `POST` | `/api/v1/auth/logout` | Public | Clears the HTTP-only auth cookie. |
| `GET` | `/api/v1/auth/me` | Authenticated | Returns live user profile from MongoDB (never returns `password`). |
| `GET` | `/api/v1/users` | Admin | Lists users (`?role=`, `?isActive=`). |
| `GET` | `/api/v1/users/:id` | Admin | Fetches single user safe profile. |
| `PATCH` | `/api/v1/users/:id/status` | Admin | Updates `{ isActive: boolean }` (prevents self-deactivation). |

---

## 3. Loan Applications

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/applications` | Authenticated (rate limited) | Creates application with concurrency-safe `FR-YYYY-XXXXXX` ID & audit log. |
| `GET` | `/api/v1/applications` | Analyst (own) / Admin (all) | Paginated list (`page`, `limit`, `search`, `status`, `loanPurpose`, `fromDate`, `toDate`, `sortBy`, `sortOrder`). |
| `GET` | `/api/v1/applications/:id` | Owner / Admin | Fetches full application detail (excludes soft-deleted). |
| `PATCH` | `/api/v1/applications/:id` | Owner / Admin (rate limited) | Updates editable fields & enforces status transitions (`draft` ↔ `pending_review` → `completed`/`withdrawn`). |
| `DELETE` | `/api/v1/applications/:id` | Owner / Admin (rate limited) | Soft-deletes (`isDeleted: true`, `deletedAt`) & records audit event. |

---

## 4. Dashboard

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/dashboard/overview` | Analyst (own) / Admin (all) | MongoDB aggregation KPIs, trends, status pipeline, recent applications, and live `highRiskApplications` (`null` when 0 assessments exist). Supports `?range=all\|7d\|30d\|90d\|6m\|1y`. |

---

## 5. Risk Assessments & SHAP Explainability (Phase 4)

All ML calls transmit **strictly non-PII features** (no name, email, phone, or employer). No fake fallback predictions are ever returned if FastAPI is unreachable (`503`), times out (`504`), or returns malformed data (`502`).

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/applications/:id/assessments` | Owner / Admin (rate limited) | Scores application via FastAPI `POST /predict` + `POST /explainability/local`, stores immutable versioned `RiskAssessment` (`assessmentNumber`), logs `assessment.created` in `AuditLog`. Blocks withdrawn applications (`400`), zero monthly income (`400`), and concurrent duplicate requests (`409`). |
| `GET` | `/api/v1/applications/:id/assessments` | Owner / Admin | Lists immutable assessment history for one application (`assessmentNumber` desc). |
| `GET` | `/api/v1/assessments` | Analyst (own) / Admin (all) | Paginated assessment history (`page`, `limit`, `riskLabel`, `applicationId`). |
| `GET` | `/api/v1/assessments/:id` | Owner / Admin | Fetches full persisted assessment including `featureSnapshot` and `explanation`. |
| `GET` | `/api/v1/assessments/:id/explanation` | Owner / Admin | Fetches SHAP explanation breakdown and calibration note for one assessment. |
| `GET` | `/api/v1/assessments/explainability/global` | Authenticated | Proxies active model global TreeSHAP feature importance from FastAPI `GET /explainability/global`. |

### Sample `POST /api/v1/applications/:id/assessments` Response (`201 Created`)

```json
{
  "success": true,
  "message": "Risk assessment generated successfully.",
  "data": {
    "assessment": {
      "id": "6b2695bd0464315c0d141d90",
      "applicationRef": "6b2695bd0464315c0d141d88",
      "applicationId": "FR-2026-000001",
      "assessmentNumber": 1,
      "modelName": "xgboost",
      "modelVersion": "v1.0.0",
      "defaultProbability": 0.75,
      "prediction": 1,
      "riskLabel": "high_risk",
      "decisionThreshold": 0.2252,
      "status": "completed",
      "featureSnapshot": {
        "requestedLoanAmount": 32000,
        "loanTermMonths": 60,
        "annualIncome": 48000,
        "debtToIncomeRatio": 34,
        "employmentYears": 2,
        "creditScore": 660,
        "creditHistoryYears": 5,
        "latePayments": 2,
        "loanPurpose": "business"
      },
      "explanation": {
        "method": "TreeSHAP",
        "explanationSpace": "log_odds_uncalibrated_xgboost",
        "calibrationApplied": true,
        "baseValue": 0.001883,
        "shapSum": 2.145049,
        "uncalibratedMargin": 2.146931,
        "uncalibratedProbability": 0.89538,
        "additivityError": 0.00000017,
        "contributions": []
      }
    }
  }
}
```
