# FinRisk AI — Development Roadmap

This roadmap tracks FinRisk AI from initial scaffolding through production readiness. Each phase must satisfy its exit criteria before the next phase begins.

---

## Phase 1 — Project Foundation & UI Design System *(Completed)*

**Goal:** Establish a clean, runnable three-service monorepo, financial SaaS design system, responsive dashboard shell, architecture documentation, and verified health endpoints.

- [x] Monorepo structure (`frontend/`, `backend/`, `ml-service/`, `docs/`)
- [x] React.js (JS) + Vite + Tailwind CSS design system (warm off-white, deep navy, muted teal, Inter)
- [x] Responsive Sidebar, Topbar, Breadcrumbs, and AppLayout
- [x] Reusable UI components (`MetricCard`, `RiskBadge`, `DataTable`, `PageHeader`, `EmptyState`, `LoadingState`, `ErrorState`)
- [x] Overview dashboard with clearly labeled sample/demo data and Recharts risk distribution chart
- [x] Express.js (ES modules) backend with CORS, env config, centralized error handling, `/api/v1/health`
- [x] FastAPI ML service with Pydantic config/schemas and `/health`
- [x] Complete RAG architectural plan in `docs/ARCHITECTURE.md`
- [x] Setup instructions, `.gitignore`, and `.env.example` templates

**Non-Goals (Explicitly Deferred):** Database persistence, authentication, real ML model training/inference, PDF ingestion, vector search, Gemini API calls, LangGraph workflows.

---

## Phase 2 — Database Layer & Core Loan Application APIs

### Phase 2A — MongoDB Atlas Database Integration *(Completed)*

**Goal:** Establish a real, resilient MongoDB Atlas connection and live health monitoring before building schemas or CRUD APIs.

- [x] Validate required `MONGODB_URI` and load `PORT`, `NODE_ENV`, `FRONTEND_URL` through `src/config/env.js`
- [x] Implement shared Mongoose 8 connection module (`src/config/database.js`) with timeouts, event listeners, duplicate-connection guard, and secret redaction
- [x] Gate Express startup on successful initial MongoDB Atlas connection
- [x] Implement graceful shutdown (`SIGINT` / `SIGTERM`) closing HTTP server and Mongoose cleanly
- [x] Update `GET /api/v1/health` to return live Mongoose `readyState` (`200` connected, `503` disconnected)
- [x] Organize `src/models/` registry for future `User`, `LoanApplication`, `RiskAssessment`, `AuditLog`, `KnowledgeDocument`, and `DocumentChunk` models (including RAG vector search conventions)
- [x] Update `README.md`, `docs/ARCHITECTURE.md`, and roadmap documentation

### Phase 2B — Authentication & User Management *(Completed)*

**Goal:** Implement real MongoDB-backed authentication, HTTP-only JWT cookies, RBAC, and frontend auth integration.

- [x] Implement `User` Mongoose schema with `bcrypt` password hashing, unique lowercase email, `select: false` password, and default `analyst` role
- [x] Build `/api/v1/auth/register`, `/login`, `/logout`, and `/me` with strict input validation and mass-assignment protection
- [x] Issue signed JWTs in HTTP-only cookies (`SameSite=Lax`, `Secure` in production) — zero `localStorage`/`sessionStorage` tokens
- [x] Add `helmet`, `cookie-parser`, login/register rate limiting, `authenticate` and `authorize` RBAC middleware
- [x] Build admin-only `/api/v1/users` listing and status toggle APIs plus secure `npm run seed:admin` bootstrap script
- [x] Build `AuthContext`, `ProtectedRoute`, `LoginPage`, `RegisterPage`, `ProfilePage`, `AdminUsersPage`, and integrate live user info into Sidebar & Topbar
- [x] Write and pass 14/14 integration tests against an isolated MongoDB Atlas test database (`finrisk_ai_test_phase2b`)

### Phase 2C — Loan Application Management & Live Dashboard *(Completed)*

**Goal:** Replace Phase 1 dashboard demo data with real MongoDB-backed loan application management, audit logging, and live aggregations.

- [x] Implement `Counter`, `LoanApplication` (PII separated from ML feature extraction), and immutable non-PII `AuditLog` schemas with compound indexes
- [x] Implement concurrency-safe `FR-YYYY-XXXXXX` application ID generation
- [x] Implement `/api/v1/applications` CRUD with ownership/admin scoping, controlled status transitions, search/filter/sort/pagination, and soft deletion
- [x] Implement `GET /api/v1/dashboard/overview` using real MongoDB aggregation pipelines (honestly returning `highRiskApplications: null` until ML scoring)
- [x] Redesign dashboard & shell matching the light sidebar / cobalt blue / KPI sparkline / pipeline reference layout
- [x] Build live `LoanApplicationsPage`, multi-section `LoanApplicationForm`, `CreateApplicationPage`, `ApplicationDetailPage`, `EditApplicationPage`, and `ConfirmDialog`
- [x] Write and pass 29/29 backend integration tests across isolated Atlas test DBs (`finrisk_ai_test_phase2b`, `finrisk_ai_test_phase2c`)

---

## Phase 3 — ML Data Pipeline & Risk Scoring Model *(Completed)*

**Goal:** Build a reproducible, evaluated credit risk prediction model in `ml-service/`.

- [x] Inspected real LendingClub dataset (`accepted_2007_to_2018Q4.csv`, `2,260,701` raw rows → `1,345,310` resolved `Fully Paid`/`Charged Off` loans)
- [x] Implemented streaming EDA (`training/eda.py`) saving JSON stats and 5 plots to `artifacts/eda/`
- [x] Implemented canonical 9-feature schema, leakage guard, and LendingClub ↔ `LoanApplication` mapping (`preprocessing/features.py`, `docs/FEATURE_MAPPING.md`)
- [x] Implemented strict chronological train/validation/test splitting (`70/15/15` by `issue_d`)
- [x] Trained and compared Logistic Regression, Random Forest, and XGBoost with training-only preprocessing and class imbalance weighting
- [x] Selected `xgboost v1.0.0` strictly on validation ROC-AUC (`0.6662`), applied validation isotonic calibration (Brier `0.2199` → `0.1746`), and evaluated on held-out test set (`ROC-AUC 0.6738`, `PR-AUC 0.3349`, `Recall 0.7247`, `Brier 0.1580`)
- [x] Saved versioned artifacts under `ml-service/models/v1.0.0/` and evaluation charts under `ml-service/artifacts/evaluation/`
- [x] Implemented FastAPI `GET /ready` and `POST /predict` with Pydantic validation and honest `503` when model is absent
- [x] Passed `7/7` isolated `pytest` tests and verified live inference against `v1.0.0`

---

## Phase 4 — SHAP Explainability & Backend–ML Integration *(Completed)*

**Goal:** Make every credit risk score transparent and auditable for financial analysts.

- [x] Integrated `shap.TreeExplainer` (`shap 0.54.1`) with existing `xgboost v1.0.0` (no retraining) in `ml-service/explainability/shap_explainer.py`, fixing SHAP 0.54 lazy `expected_value` initialization
- [x] Generated real global TreeSHAP summary (`models/v1.0.0/global_shap.json`, `5,000` held-out test loans)
- [x] Exposed `GET /explainability/global` and `POST /explainability/local` with calibration-vs-log-odds transparency
- [x] Built Express `mlClient.js` (env URL/timeout, non-PII payload validation, explicit `502`/`503`/`504` error handling)
- [x] Implemented immutable versioned `RiskAssessment` Mongoose model (`{ applicationRef, assessmentNumber }` unique index) + `AuditLog` tracking (`assessment.created`)
- [x] Implemented authenticated `/api/v1/applications/:id/assessments`, `/api/v1/assessments`, `/api/v1/assessments/:id`, `/api/v1/assessments/:id/explanation`, and `/api/v1/assessments/explainability/global`
- [x] Wired live `highRiskApplications` into `GET /api/v1/dashboard/overview` from persisted latest assessments
- [x] Built `RiskAssessmentsPage`, `AssessmentDetailPage`, `ShapContributionChart`, and integrated Run Assessment + history inside `ApplicationDetailPage`
- [x] Verified `11/11` pytest tests, `36/36` backend tests, live E2E Express ↔ FastAPI ↔ Atlas flow (`additivityError: 1.7e-7`), and frontend build

---

## Phase 5 — RAG Foundation: PDF Ingestion, Embeddings & Atlas Vector Search *(Completed & Live Verified)*

**Goal:** Build the real document knowledge pipeline — zero mock retrieval or fake embeddings.

- [x] Implemented `KnowledgeDocument` and `DocumentChunk` Mongoose schemas with SHA-256 duplicate protection and lifecycle states (`uploaded`/`processing`/`ready`/`failed`/`deleting`)
- [x] Implemented private **MongoDB GridFS** PDF storage (`knowledge_pdfs` bucket) with safe streaming download and full deletion cleanup
- [x] Implemented `pdfValidation.js` (`.pdf`, MIME, `%PDF-`, size, path traversal stripping) and `pdfExtractor.js` (`pdfjs-dist` page-by-page extraction, repeated header/footer removal, heading detection, encrypted/malformed/scanned PDF rejection)
- [x] Implemented `chunkingService.js` (paragraph/sentence/overlap, `pageStart`/`pageEnd`, deterministic `chunkId`)
- [x] Implemented `embeddingService.js` using official **`@google/genai`** SDK (`gemini-embedding-001`, `outputDimensionality: 768`, `RETRIEVAL_DOCUMENT`/`RETRIEVAL_QUERY`, dimension validation, retry/backoff, timeout, concurrency cap)
- [x] Implemented `vectorSearchService.js` with real MongoDB Atlas `$vectorSearch` pre-filtering (`ownerId`, `documentStatus: 'ready'`, optional `documentRef`) and explicit `503` when index is missing (zero local fallback)
- [x] Implemented authenticated `/api/v1/knowledge/*` REST APIs and live `KnowledgeBasePage.jsx` UI
- [x] Documented `RAG_ARCHITECTURE.md`, `DOCUMENT_INGESTION.md`, `EMBEDDING_CONFIGURATION.md`, `ATLAS_VECTOR_SEARCH.md`, `RAG_API.md`, and `PHASE5_TESTING_REPORT.md`
- [x] Verified `GEMINI_API_KEY` configured (`gemini-embedding-001`, `768` dims) and Atlas Vector Search index `finrisk_document_chunks_vector_index` `READY` & `queryable: true` across all 3 shards
- [x] Passed live E2E ingestion, Gemini embedding, Atlas `$vectorSearch` retrieval (`score: 0.820708` / `0.857213`), ownership isolation (`404`), admin retrieval (`200`), and full deletion cleanup (`remainingChunks=0`, `remainingGridFs=0`)

---

## Phase 6 — Grounded AI Financial Assistant & LangGraph Orchestration *(Completed & Live Verified)*

**Goal:** Deliver a citation-backed analyst assistant orchestrated with LangGraph and Gemini 2.5 Flash.

- [x] Scaffolded stateless Python FastAPI orchestration microservice (`assistant-service/`, port `:8001`) with `langgraph 1.3.5` and `google-genai 2.34.0` (`gemini-2.5-flash`)
- [x] Implemented explicit 8-node `StateGraph` (`input_validation`, `intent_classification`, `retrieve_documents`, `fetch_risk_assessment`, `assemble_context`, `generate_answer`, `validate_answer`, `finalize_response`) with bounded tool calls (`MAX_TOOL_CALLS = 3`)
- [x] Added prompt-injection blocking, untrusted document tagging, secret scrubbing, deterministic citation validation, and transient Gemini retry/backoff
- [x] Added timing-safe internal service auth (`X-Internal-Service-Token`) and strictly allowlisted read-only callbacks (`/api/v1/internal/assistant/retrieve`, `/api/v1/internal/assistant/assessment-context`)
- [x] Implemented `Conversation` Mongoose model (`CV-YYYY-XXXXXX`), `AuditLog` tracking (`assistant.chatted`), rate limiting, and `/api/v1/assistant/*` CRUD + chat APIs
- [x] Built live `AssistantPage.jsx` with conversation sidebar, inline rename, delete confirmation, context filters, evidence badges, risk context card, and expandable verified source citations
- [x] Verified `13/13` assistant pytest, `11/11` ML regression pytest, `53/53` backend integration tests, `vite build`, and live E2E against MongoDB Atlas + Atlas `$vectorSearch` + `gemini-embedding-001` + `gemini-2.5-flash`
- [x] Created `AI_ASSISTANT_ARCHITECTURE.md`, `LANGGRAPH_WORKFLOW.md`, `CONVERSATION_MEMORY.md`, `AI_GROUNDING_AND_SAFETY.md`, `ASSISTANT_API.md`, and `PHASE6_TESTING_REPORT.md`

---

## Phase 7 — Compliance Reports, Testing & Production Hardening *(Completed)*

**Goal:** Prepare FinRisk AI for portfolio showcase and operational reliability.

- [x] Implemented `Report` Mongoose model (`RP-YYYY-XXXXXX`), private `compliance_reports` GridFS storage, and `AuditLog` tracking (`report.generated`, `report.downloaded`, `report.exported_csv`, `report.deleted`)
- [x] Implemented `pdf-lib` generators for **Credit Risk Assessment PDF** (TreeSHAP table + calibrated vs. uncalibrated note) and **Financial Credit Memo PDF** (Model / Policy Evidence / Analyst Notes clearly separated)
- [x] Implemented formula-injection-safe, PII-minimized CSV exports for risk assessments, loan applications, and aggregated portfolio summaries
- [x] Built live `ReportsPage.jsx` connected to `/api/v1/reports/*` with PDF downloads, CSV exports, report history, and delete confirmation
- [x] Added structured JSON logging with secret/PII redaction, `X-Request-ID` correlation propagation across Express, `ml-service`, and `assistant-service`, and `/api/v1/health/live` + `/api/v1/health/ready`
- [x] Configured Vitest + React Testing Library + `user-event` (`11/11` tests passed) and added `backend/tests/reports.test.js` (`61/61` backend tests passed, `11/11` ML pytest, `13/13` assistant pytest)
- [x] Created multi-stage non-root Dockerfiles for all 4 services, `docker-compose.yml` (`docker compose config --quiet` validated), and `.github/workflows/ci.yml`
- [x] Authored `REPORTING_AND_COMPLIANCE.md`, `TESTING_STRATEGY.md`, `DEPLOYMENT.md`, `SECURITY_HARDENING.md`, `OBSERVABILITY.md`, `CI_CD.md`, and `PRODUCTION_READINESS.md`
- [x] Built all 4 Docker images and verified `docker compose --env-file backend\.env up -d` live (all 4 containers `healthy`, `GET /api/v1/health/ready` → `overallStatus: "ready"`)
