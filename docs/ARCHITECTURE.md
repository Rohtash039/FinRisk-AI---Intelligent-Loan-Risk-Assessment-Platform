# FinRisk AI — System Architecture

## 1. Overview

**FinRisk AI** is a modular, multi-service financial intelligence and loan risk assessment platform designed around three independently runnable services:

1. **Frontend (`frontend/`)**: React + Vite + Tailwind CSS financial analyst workspace.
2. **Backend API (`backend/`)**: Node.js + Express (ES modules) orchestration API, versioned under `/api/v1`.
3. **ML Service (`ml-service/`)**: Python + FastAPI microservice hosting future credit risk models, preprocessing pipelines, and SHAP explainability.

MongoDB Atlas serves as the primary operational database (connected via Mongoose in **Phase 2A**) and will host **MongoDB Atlas Vector Search** for RAG in Phase 5. Authentication, loan application CRUD, ML prediction models, and RAG runtime are not active yet.

```mermaid
flowchart LR
    User["Financial Analyst"] --> FE["Frontend (React + Vite :5173)"]
    FE -->|"REST /api/v1"| BE["Backend API (Express :5000)"]
    BE -->|"Mongoose 8 (Active Phase 2A)"| DB[("MongoDB Atlas")]
    BE -->|"HTTP JSON (Planned Phase 4)"| ML["ML Service (FastAPI :8000)"]
    BE -->|"RAG & Vector Search (Planned Phase 5)"| VS[("Atlas Vector Search")]
    BE -->|"Embeddings & Generation (Planned Phase 5-6)"| Gemini["Gemini API"]
    BE -->|"Agent Orchestration (Planned Phase 6)"| LG["LangGraph Workflow"]
```

---

## 2. Repository Structure

```text
FinRisk-AI/
├── frontend/                   # React.js (JS) + Vite + Tailwind CSS
│   └── src/
│       ├── assets/             # Static assets and brand marks
│       ├── components/
│       │   ├── common/         # Reusable design-system primitives
│       │   ├── dashboard/      # Domain charts and activity panels
│       │   └── layout/         # Sidebar and Topbar shells
│       ├── context/            # UI state context (e.g., mobile sidebar)
│       ├── data/               # Clearly labeled Phase 1 demo data only
│       ├── hooks/              # Custom React hooks
│       ├── layouts/            # Route layout wrappers
│       ├── pages/              # Top-level route views
│       └── services/           # Axios client and API modules
├── backend/                    # Node.js + Express.js (ES modules)
│   └── src/
│       ├── config/             # Environment and CORS configuration
│       ├── controllers/        # HTTP route controllers
│       ├── middleware/         # Logging, 404, centralized error handling
│       ├── models/             # Future Mongoose schemas
│       ├── routes/             # Versioned /api/v1 route definitions
│       ├── services/           # Business and external integration services
│       └── utils/              # Shared error and async helpers
├── ml-service/                 # Python + FastAPI
│   ├── app/
│   │   ├── api/                # FastAPI routers (/health, future /predict)
│   │   ├── core/               # Configuration and settings
│   │   └── schemas/            # Pydantic request/response contracts
│   ├── models/                 # Trained model artifacts (git-ignored)
│   ├── training/               # Training & evaluation pipelines (future)
│   ├── preprocessing/          # Feature engineering & validation (future)
│   └── explainability/         # SHAP attribution generation (future)
└── docs/
    ├── ARCHITECTURE.md
    └── DEVELOPMENT_ROADMAP.md
```

---

## 3. Service Boundaries & Phase 1 Responsibilities

### 3.1 Frontend (`frontend/`)
- Built strictly with JavaScript (`.js`, `.jsx`) — no TypeScript.
- Uses React Router DOM v6 for client-side navigation across:
  - `/` — Overview dashboard
  - `/applications` — Loan Applications queue
  - `/assessments` — Risk Assessments (Phase 3–4 placeholder)
  - `/assistant` — AI Financial Assistant (RAG + LangGraph planned)
  - `/knowledge-base` — Financial Document Knowledge Base (PDF ingestion planned)
  - `/reports` — Compliance & Risk Reports (planned)
  - `/settings` — Live Service Health & Workspace Environment view
- **Auth & Protected Routing (Phase 2B):** `AuthContext` hydrates session state on load via `GET /api/v1/auth/me` using Axios `withCredentials: true`. `ProtectedRoute` redirects unauthenticated users to `/login` and enforces optional `allowedRoles` (e.g., `/admin/users` restricted to `admin`). Public pages include `/login` and `/register`; authenticated users also have `/profile`.
- Communicates with the backend and ML service through a centralized Axios client (`src/services/apiClient.js`).
- Any sample records in `src/data/demoData.js` are strictly for Phase 1 UI layout validation and are explicitly labeled as demo data — never presented as live database records or model predictions.

### 3.2 Backend API (`backend/`)
- Node.js ES modules (`"type": "module"`).
- API versioning via `/api/v1` prefix.
- Middleware pipeline: CORS → JSON body parser → request logger → route handlers → 404 handler → centralized error handler.
- **Database Connection Architecture (`src/config/database.js`):**
  - Validates `MONGODB_URI` via `validateDatabaseEnv()` (rejects missing values, placeholders, and invalid schemes without exposing secrets).
  - Opens a single shared Mongoose 8 connection with bounded timeouts (`serverSelectionTimeoutMS: 10000`, `connectTimeoutMS: 10000`, `socketTimeoutMS: 45000`, `maxPoolSize: 10`) and guards against duplicate concurrent connection attempts.
  - Registers one-time connection lifecycle listeners (`connected`, `reconnected`, `disconnected`, `error`) with URI redaction on error logs.
  - `src/server.js` connects to MongoDB Atlas **before** calling `app.listen()`, ensuring requests are never accepted prior to initial database readiness.
  - Handles `SIGINT` and `SIGTERM` gracefully by closing the HTTP server first, then closing Mongoose cleanly with a 10-second safety exit timer.
- **Live Health Endpoint (`GET /api/v1/health`):** Reads real `mongoose.connection.readyState` via `getDatabaseStatus()`. Returns HTTP `200` (`success: true`, `database.status: "connected"`) only when `readyState === 1`; otherwise returns HTTP `503` (`success: false`) with the actual state (`disconnected`, `connecting`, or `disconnecting`). Internal DB errors and URIs are never returned.
- **Authentication & RBAC (Phase 2B):**
  - `User` Mongoose schema (`src/models/User.js`) with unique lowercase email normalization, `bcrypt` hashing (12 rounds) in a pre-save hook, `select: false` password field, `analyst` default role, and `toSafeJSON()` stripping internal fields.
  - Signed JWTs (`src/utils/jwt.js`) issued inside HTTP-only cookies (`finrisk_auth`, `httpOnly: true`, `sameSite: 'lax'`, `secure: true` in production, aligned `maxAge`). Zero token storage in browser `localStorage` / `sessionStorage`.
  - Security middleware: `helmet()`, `cookie-parser`, `express-rate-limit` on `/auth/login` and `/auth/register`, strict CORS allow-list with `credentials: true`, generic login errors preventing email enumeration, and strict allow-listed payload validation preventing mass assignment and role escalation.
  - `authenticate` verifies the JWT cookie and loads the live user from MongoDB (so deactivated/deleted users are rejected immediately). `authorize(...roles)` enforces `analyst` / `admin` access.
  - Admin bootstrap script (`src/scripts/bootstrapAdmin.js`) creates admin accounts strictly via environment variables — no public admin registration endpoint exists.
- **Loan Applications, Ownership & Audit Logging (Phase 2C):**
  - `LoanApplication` (`src/models/LoanApplication.js`) stores `applicant`, `employment`, `financial`, `loan`, and `credit` sub-documents separately so contact PII is excluded from future ML feature vectors (`toMLFeaturePayload()`).
  - Atomic yearly `Counter` (`src/models/Counter.js`) guarantees concurrency-safe `FR-YYYY-XXXXXX` IDs.
  - Controlled status transitions: `draft` ↔ `pending_review`, `draft`/`pending_review` → `withdrawn`, `pending_review` → `completed` (`completed` and `withdrawn` are terminal).
  - Soft deletion sets `isDeleted: true` and `deletedAt`; `buildAccessFilter(user)` enforces `isDeleted: false` and ownership (`createdBy: user._id` for analysts; full scope for admins) directly inside every MongoDB query and aggregation.
  - Compound indexes cover `{ createdBy, isDeleted, createdAt }`, `{ isDeleted, status, createdAt }`, `{ isDeleted, 'loan.loanPurpose', createdAt }`, and `{ isDeleted, 'applicant.fullName' }`.
  - `AuditLog` (`src/models/AuditLog.js`) records immutable non-PII lifecycle events (`application.created`, `application.updated`, `application.status_changed`, `application.deleted`).
  - `GET /api/v1/dashboard/overview` runs real MongoDB `$facet`/`$group` aggregations and explicitly returns `highRiskApplications: null` until Phases 3–4 ML scoring is active.
- **Live Risk Assessments & SHAP (`RiskAssessment`):** Node.js calls FastAPI via `src/services/mlClient.js` (strict non-PII payload, `ML_SERVICE_TIMEOUT_MS`, response validation, explicit `502`/`503`/`504` errors — never fake predictions). Each run writes an immutable versioned `RiskAssessment` (`assessmentNumber`), logs `assessment.created` in `AuditLog`, and updates `GET /api/v1/dashboard/overview` `highRiskApplications` from latest persisted assessments.
- **Models Registry (`src/models/`):** `User`, `Counter`, `LoanApplication`, `AuditLog`, and `RiskAssessment` are active; `KnowledgeDocument` and `DocumentChunk` remain planned for Phase 5.

### 3.3 ML Service (`ml-service/`)
- FastAPI service exposing:
  - `GET /health` — service metadata and live `model_registry` status (`loaded` / `not_loaded`).
  - `GET /ready` — returns HTTP `200` only when a validated trained model artifact is loaded (`503` otherwise).
  - `POST /predict` — validates non-PII borrower features via Pydantic (`extra="forbid"`), applies the exact saved scikit-learn preprocessing pipeline + validation-fitted isotonic calibrator, and returns default probability, binary risk prediction, threshold, model name, and version (returns `503` if artifact is missing — never fabricates predictions).
  - `GET /explainability/global` — returns TreeSHAP global feature importance computed on `5,000` held-out LendingClub test loans (`models/v1.0.0/global_shap.json`, with native XGBoost gain fallback if cache absent).
  - `POST /explainability/local` — returns exact TreeSHAP feature contributions in uncalibrated XGBoost log-odds space (aggregated to canonical 9 features, additivity error `< 1e-6`), alongside final Isotonic-calibrated `defaultProbability` and an explicit `calibrationNote`.
- Trained on `1,345,310` resolved LendingClub loans (`2007-06`..`2018-12`) with strict chronological splitting (`models/v1.0.0`, `xgboost`, test ROC-AUC `0.6738`, Brier `0.1580`). See `ml-service/docs/DATASET.md`, `FEATURE_MAPPING.md`, `MODEL_EVALUATION.md`, and `SHAP_EXPLAINABILITY.md`.

---

## 4. UI Design System Direction (Updated Phase 2C)

FinRisk AI uses a crisp, high-trust light financial SaaS workspace:

| Token | Value | Usage |
| :--- | :--- | :--- |
| Canvas | `#F5F7FA` | Clean cool off-white workspace background |
| Surface | `#FFFFFF` | Sidebar, topbar, KPI cards, tables, modals |
| Border | `#E5E7EB` | Hairline neutral borders |
| Primary Blue | `#1A63F8` | Active sidebar pill, primary CTAs, volume chart, focus rings |
| KPI Accents | `#16A34A` / `#1A63F8` / `#EA8A1A` / `#7C3AED` | Top accent borders & icon badges on Overview KPI cards |
| Typography | `Inter` + `tabular-nums` | Crisp legibility and aligned financial figures |

---

## 5. Planned RAG Architecture (Mandatory Core Feature)

Retrieval-Augmented Generation (**RAG**) is a first-class architectural pillar of FinRisk AI. It will ground analyst Q&A, underwriting policy lookups, and risk narrative generation in real financial PDFs (credit policies, borrower financial statements, regulatory guidelines, and audit memos).

> **Phase 1 Status:** Architecture only. No mock vector search, fake embeddings, or hardcoded AI responses exist in the codebase.

### 5.1 End-to-End RAG Workflow

```mermaid
flowchart TD
    subgraph Ingestion ["1. Document Ingestion Pipeline"]
        PDF["Financial PDF Upload"] --> Validate["Validate File Type, Size & Metadata"]
        Validate --> Extract["Text Extraction (page-aware)"]
        Extract --> Clean["Normalize Headers, Tables & Whitespace"]
        Clean --> Chunk["Semantic / Recursive Chunking + Overlap"]
        Chunk --> Embed["Gemini Embedding API"]
        Embed --> Store[("MongoDB Atlas Collection + Vector Search Index")]
    end

    subgraph Query ["2. Grounded Query & Agent Orchestration"]
        Q["Analyst Question"] --> LG["LangGraph State Graph"]
        LG --> Route{"Classify Intent & Filters"}
        Route -->|"Policy / Document Query"| QEmbed["Embed Query (Gemini Embedding API)"]
        Route -->|"Applicant Risk Lookup"| FetchRisk["Query Loan & Assessment Records"]
        QEmbed --> Retrieve["MongoDB Atlas $vectorSearch (Top-K + Metadata Filter)"]
        Retrieve --> Context["Assemble Grounded Context & Citations"]
        FetchRisk --> Context
        Context --> Generate["Gemini API Grounded Synthesis"]
        Generate --> Verify["Citation & Grounding Check"]
        Verify --> Output["Answer + Page/Document Citations + Confidence Note"]
    end
```

### 5.2 Modular RAG Service Boundaries (Target Layout)

To keep RAG independently maintainable and testable, future phases will introduce dedicated modules under `backend/src/services/rag/` (or a dedicated RAG router if offloading heavy PDF parsing to Python):

1. **`ingestion/`**: PDF validation, page-aware text extraction, metadata tagging (`documentId`, `title`, `category`, `uploadedBy`, `effectiveDate`, `pageNumber`, `chunkIndex`).
2. **`chunking/`**: Configurable token/character chunking with overlap (`RAG_CHUNK_SIZE`, `RAG_CHUNK_OVERLAP`) preserving paragraph and section boundaries.
3. **`embeddings/`**: Thin adapter wrapping the **Gemini Embedding API** with batching, retry/backoff, and explicit error propagation (never silently returning zero-vectors).
4. **`vectorStore/`**: Repository module managing MongoDB Atlas document chunk storage and `$vectorSearch` aggregation pipelines with metadata pre-filtering (`documentType`, `applicationId`, `status`).
5. **`retrieval/`**: Semantic retrieval, top-K ranking (`RAG_TOP_K`), and minimum similarity score thresholds to return explicit "insufficient source context" messages when evidence is missing.
6. **`orchestration/`**: **LangGraph** workflow coordinating intent routing, structured loan-data lookup, vector retrieval, grounded Gemini generation, citation formatting, and safe fallback when sources do not support an answer.
7. **`citations/`**: Deterministic citation mapping linking each referenced claim back to `documentId`, `title`, `pageNumber`, and excerpt snippet.

### 5.3 MongoDB Document Chunk Schema (Planned)

Each vector-indexed chunk will store:
- `documentId` (`ObjectId` ref to `KnowledgeDocument`)
- `chunkIndex` (`Number`)
- `text` (`String`)
- `embedding` (`[Number]`, matching the configured Gemini embedding model dimensionality)
- `metadata` (`{ title, category, sourceFilename, pageNumber, sectionHeading, applicationId?, uploadedAt }`)
- `embeddingModel` (`String`, for safe re-indexing when models change)

### 5.4 Grounding & Safety Rules for Future RAG Implementation
- Never fabricate citations or invent numbers absent from retrieved chunks or persisted database records.
- Surface source metadata (document title, page number, section, and upload date) with every grounded answer.
- Return an explicit insufficient-context response if similarity scores fall below threshold.
- Log retrieval latency, model identifier, and chunk IDs for auditability — never log API keys or raw sensitive borrower PII in plain debug logs.

---

## 6. Security & Configuration Principles

- All secrets reside in service-local `.env` files ignored by Git.
- Only placeholder variable names are committed in `.env.example`.
- CORS allow-lists are environment-driven and never default to unrestricted wildcard credentials.
- Centralized error handling suppresses internal stack traces in production mode.
