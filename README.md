# FinRisk AI

**Intelligent Loan Risk Assessment & Financial Intelligence Platform**

FinRisk AI is a full-stack financial analyst workspace combining loan application intake, XGBoost default risk scoring with TreeSHAP explainability, PDF knowledge-base RAG with offline OCR fallback and MongoDB Atlas Vector Search, a grounded LangGraph + Gemini 2.5 Flash financial assistant, and compliance PDF/CSV reporting.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React.js (JavaScript), Vite 6, Tailwind CSS, React Router DOM 7, Axios, Recharts, Lucide React |
| **Backend** | Node.js 22+, Express.js (ES modules), Mongoose 8, JWT (HTTP-only cookies), `bcrypt`, `google-auth-library`, Helmet, `cookie-parser`, `express-rate-limit`, `pdf-lib`, `pdfjs-dist`, `tesseract.js` |
| **Database & Storage** | MongoDB Atlas (Mongoose 8, GridFS buckets for PDFs & compliance reports, Atlas Vector Search `finrisk_document_chunks_vector_index`) |
| **ML Service** | Python 3.10+, FastAPI, Pydantic v2, Scikit-learn, XGBoost `v1.0.0`, TreeSHAP |
| **AI Assistant Service** | Python 3.10+, FastAPI, LangGraph, `google-genai` (`gemini-2.5-flash`) |
| **Embeddings** | Gemini `gemini-embedding-001` (`768` dimensions via `@google/genai`, batched) |
| **Deployment** | Multi-stage non-root Dockerfiles, Docker Compose, `nginx-unprivileged` reverse proxy (`/api/`), GitHub Actions CI |

---

## Repository Structure

```text
FinRisk-AI/
├── frontend/              # React + Vite analyst workspace (Nginx port 8080 in Docker)
├── backend/               # Express.js REST API (/api/v1, port 5000)
├── ml-service/            # FastAPI XGBoost v1.0.0 + TreeSHAP microservice (port 8000)
├── assistant-service/     # FastAPI LangGraph + Gemini 2.5 Flash orchestrator (port 8001)
├── docs/                  # Architecture, API, Atlas Vector Search, deployment & security docs
├── .github/workflows/     # CI workflow
├── docker-compose.yml     # Multi-service container orchestration
├── .env.example           # Root environment template (placeholders only)
├── .gitignore
└── README.md
```

---

## Prerequisites

- **Node.js** `>=22.13.0` and **npm** (uses `node:22-alpine` in Docker)
- **Python** `3.10+` (uses `python:3.12-slim` in Docker)
- **MongoDB Atlas** cluster (TLS `mongodb+srv://` URI)
- **Gemini API key** (for `gemini-embedding-001` embeddings and `gemini-2.5-flash` answers)
- **Google OAuth 2.0 Web Client ID** *(optional — required only for Sign in / Continue with Google)*
- **Docker Desktop** *(for containerized deployment)*

---

## Pre-Deployment Setup

### 1. MongoDB Atlas Network & Database
- Allow-list your deployment server's outbound IP (or configure VPC peering / PrivateLink) in **Atlas → Network Access**.
- Ensure the database user has read/write permissions on `finrisk_ai` (or your `MONGODB_DB_NAME`).

### 2. MongoDB Atlas Vector Search Index
RAG semantic search **does not** use a local cosine fallback. Create the Vector Search index directly in Atlas on collection `document_chunks` named `finrisk_document_chunks_vector_index` (`768` dimensions, `cosine` similarity, filter fields `ownerId`, `documentStatus`, `documentRef`).

See [docs/ATLAS_VECTOR_SEARCH.md](./docs/ATLAS_VECTOR_SEARCH.md) for the exact JSON definition and step-by-step setup. Wait until the index status is **`READY`**.

### 3. Secrets Generation
Generate strong, unique secrets and store them in your secret manager or local git-ignored `.env` files (never commit them):

```bash
# JWT_SECRET (minimum 32 chars) and INTERNAL_SERVICE_SECRET (recommended 64 hex chars)
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

`INTERNAL_SERVICE_SECRET` **must be identical** in both `backend/.env` and `assistant-service/.env`.

### 4. Google Sign-In OAuth *(Optional)*
1. Open [Google Cloud Console → APIs & Services → Credentials](https://console.cloud.google.com/apis/credentials).
2. Configure the **OAuth consent screen** (add test emails under **Test users** if the app stays in *Testing* mode).
3. Create an **OAuth client ID** → **Web application**.
4. Add **Authorized JavaScript origins** for every environment where users sign in:
   - `http://localhost:5173` (Vite dev)
   - `http://localhost:8080` (Docker Compose local)
   - `https://<your-production-domain>` (production)
5. Set **only** the Client ID (`*.apps.googleusercontent.com`) as `GOOGLE_CLIENT_ID` in `backend/.env` (no Client Secret is required for Google Identity Services ID-token verification).
6. Restart the backend after changing `GOOGLE_CLIENT_ID`.

### 5. Existing Database Index Migration *(Upgrading Existing Deployments Only)*
If your Atlas database already has the legacy unique index `{ documentRef: 1, chunkIndex: 1 }` on `document_chunks`, run the explicit, idempotent migration **before** deploying updated backend traffic (it never runs automatically on server startup):

```bash
cd backend
node src/scripts/migrateChunkGenerationIndex.js --dry-run   # Inspect without modifying indexes
npm run migrate:chunk-indexes                               # Validate duplicates, create new index, then drop legacy index
```

It replaces `{ documentRef: 1, chunkIndex: 1 }` with `{ documentRef: 1, chunkGeneration: 1, chunkIndex: 1 }` while preserving existing legacy chunks, unrelated indexes, and GridFS files.

---

## Environment Variables

Copy each service's `.env.example` to `.env` for local runs, or inject variables via your deployment platform / secret manager.

### Backend (`backend/.env`)

| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `MONGODB_URI` | Yes | — | MongoDB Atlas connection string (`mongodb+srv://...`). Validated before server starts listening. |
| `JWT_SECRET` | Yes | — | Random secret (`32+` chars) for signing auth JWTs. |
| `INTERNAL_SERVICE_SECRET` | Yes (for Assistant) | — | Shared `32+` char secret (`64`-char hex recommended) matching `assistant-service`. |
| `GEMINI_API_KEY` | Yes (for RAG) | — | Google AI Studio key for `gemini-embedding-001` embeddings. |
| `GOOGLE_CLIENT_ID` | No | — | Web OAuth Client ID (`*.apps.googleusercontent.com`) enabling Google login/signup. |
| `NODE_ENV` | No | `development` | Set to `production` when deployed behind HTTPS (`secure: true` cookie flag). |
| `PORT` | No | `5000` | Express server port. |
| `API_PREFIX` | No | `/api/v1` | API base path. |
| `FRONTEND_URL` | No | `http://localhost:5173` | Primary allowed CORS origin (credentials enabled). |
| `CORS_ORIGINS` | No | `http://localhost:5173` | Comma-separated additional allowed CORS origins. |
| `MONGODB_DB_NAME` | No | URI default | Optional database name override (e.g., `finrisk_ai`). |
| `MONGODB_VECTOR_INDEX_NAME` | No | `finrisk_document_chunks_vector_index` | Atlas Vector Search index name. |
| `JWT_EXPIRES_IN` | No | `1d` | JWT & cookie lifetime (`15m`, `12h`, `1d`, etc.). |
| `ML_SERVICE_URL` | No | `http://localhost:8000` | FastAPI ML service URL (`http://ml-service:8000` in Docker). |
| `ML_SERVICE_TIMEOUT_MS` | No | `10000` | ML request timeout in ms (`15000` in Docker Compose). |
| `LANGGRAPH_SERVICE_URL` | No | `http://localhost:8001` | FastAPI assistant service URL (`http://assistant-service:8001` in Docker). |
| `LANGGRAPH_TIMEOUT_MS` | No | `45000` | Assistant orchestration timeout in ms. |
| `GEMINI_EMBEDDING_MODEL` | No | `gemini-embedding-001` | Embedding model name. |
| `GEMINI_EMBEDDING_DIMENSION` | No | `768` | Must match the Atlas Vector Search index dimension. |
| `GEMINI_GENERATION_MODEL` | No | `gemini-2.5-flash` | Generation model label reported in metadata/health. |
| `RAG_CHUNK_SIZE` / `RAG_CHUNK_OVERLAP` | No | `1000` / `150` | Chunking window (`overlap < size`). |
| `RAG_TOP_K` | No | `5` | Default vector retrieval count. |
| `RAG_MAX_PDF_MB` / `RAG_MAX_PDF_PAGES` | No | `15` / `150` | PDF upload limits. |
| `RAG_OCR_ENABLED` / `RAG_MAX_OCR_PAGES` | No | `true` / `60` | Offline local OCR fallback (`tesseract.js`) for scanned/image-only PDFs. |
| `RAG_GRIDFS_BUCKET` | No | `knowledge_pdfs` | Private GridFS bucket for uploaded PDFs. |
| `RAG_PROCESSING_LEASE_MS` | No | `600000` | Stale-processing lease timeout (10 min; heartbeat renews at ~1/3 interval). |
| `RAG_RECOVERY_INTERVAL_MS` | No | `300000` | Periodic stale-job recovery sweep interval (5 min). |
| `RAG_RECOVERY_ENABLED` | No | `true` | Enables startup & periodic stale processing recovery (disabled in tests). |
| `ASSISTANT_MAX_HISTORY_MESSAGES` | No | `10` | Max conversation turns forwarded to the assistant service. |

### Assistant Service (`assistant-service/.env`)
`GEMINI_API_KEY`, `GEMINI_GENERATION_MODEL` (`gemini-2.5-flash`), `BACKEND_API_URL` (`http://localhost:5000/api/v1` locally, `http://backend:5000/api/v1` in Docker), `INTERNAL_SERVICE_SECRET` (must match backend), `ASSISTANT_HOST`, `ASSISTANT_PORT` (`8001`), `ASSISTANT_CORS_ORIGINS`.

### ML Service (`ml-service/.env`)
`ML_HOST`, `ML_PORT` (`8000`), `ML_CORS_ORIGINS`, `ML_MODEL_ARTIFACTS_DIR` (`./models` locally, `/app/models` in Docker), `ML_LOG_LEVEL`. Ensure `ml-service/models/v1.0.0/` artifacts exist before building or deploying.

### Frontend (`frontend/.env`)
`VITE_API_BASE_URL` (`http://localhost:5000/api/v1` in local dev, `/api/v1` when proxied through Nginx in Docker), `VITE_ML_SERVICE_URL` (`http://localhost:8000` for local dev).

See templates: [`.env.example`](./.env.example), [`backend/.env.example`](./backend/.env.example), [`assistant-service/.env.example`](./assistant-service/.env.example), [`ml-service/.env.example`](./ml-service/.env.example), [`frontend/.env.example`](./frontend/.env.example).

---

## Option A: Deploy with Docker Compose

`docker-compose.yml` builds and runs all 4 services as non-root users on an internal bridge network; only the Nginx frontend (`8080`) is exposed externally and proxies `/api/` to `backend:5000`. `GOOGLE_CLIENT_ID`, `GEMINI_API_KEY`, `MONGODB_URI`, `JWT_SECRET`, and `INTERNAL_SERVICE_SECRET` are passed from your env file.

```bash
# 1. Ensure backend/.env contains real production/staging values (including CORS_ORIGINS / FRONTEND_URL)
# 2. Validate Compose configuration without starting containers
docker compose --env-file backend/.env config --quiet

# 3. Build images and start in detached mode
docker compose --env-file backend/.env up --build -d

# 4. Inspect container health
docker compose --env-file backend/.env ps
```

Verify live deployment:
- Frontend UI: `http://localhost:8080`
- Frontend health: `http://localhost:8080/healthz`
- Combined readiness (Atlas + ML + Assistant): `http://localhost:8080/api/v1/health/ready`

For public production hosting, set `FRONTEND_URL=https://<your-domain>`, `CORS_ORIGINS=https://<your-domain>`, `NODE_ENV=production`, and terminate TLS at your reverse proxy / load balancer. See [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md) for container details.

---

## Option B: Run Services Independently (Local / PaaS)

Start services in separate terminals (ensure `backend/.env`, `assistant-service/.env`, `ml-service/.env`, and `frontend/.env` are configured).

### 1. ML Service (`ml-service/`, port `8000`)
```bash
cd ml-service
python -m venv .venv
# Windows PowerShell: .\.venv\Scripts\Activate.ps1
# macOS / Linux:      source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000
```
Health / readiness: `GET /health`, `GET /ready`. OpenAPI docs: `http://localhost:8000/docs`.

### 2. AI Assistant Service (`assistant-service/`, port `8001`)
```bash
cd assistant-service
python -m venv .venv
# Windows PowerShell: .\.venv\Scripts\Activate.ps1
# macOS / Linux:      source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8001
```
Health: `GET /health` (reports `geminiConfigured` and `internalAuthConfigured`).

### 3. Backend API (`backend/`, port `5000`)
```bash
cd backend
npm install
npm run dev      # Development (--watch)
# Production:
npm start
```
The backend validates `MONGODB_URI`, connects to MongoDB Atlas **before** accepting traffic, and starts stale-processing recovery (unless `NODE_ENV=test` or `RAG_RECOVERY_ENABLED=false`).

Health endpoints:
- `GET /api/v1/health` (Atlas status)
- `GET /api/v1/health/live` (process liveness)
- `GET /api/v1/health/ready` (combined Atlas + ML + Assistant readiness)

### 4. Frontend (`frontend/`, port `5173`)
```bash
cd frontend
npm install
npm run dev      # Dev server at http://localhost:5173
# Production static build (output in frontend/dist/):
npm run build
```

### Secure Admin Bootstrap
Public registration and Google sign-in strictly create `analyst` users. To create an initial `admin` account via temporary shell environment variables:

```powershell
# PowerShell
cd backend
$env:ADMIN_FULL_NAME="FinRisk Admin"
$env:ADMIN_EMAIL="admin@institution.com"
$env:ADMIN_PASSWORD="<strong-password-meeting-policy>"
npm run seed:admin
```

---

## API Route Groups (`/api/v1`)

| Prefix | Purpose |
| :--- | :--- |
| `/health` | Liveness, MongoDB Atlas status, and combined ML/Assistant readiness |
| `/auth` | Register, login, logout, current user (`/me`), Google OAuth (`/google/config`, `/google`) |
| `/users` | Admin-only user listing, profile view, and active/inactive toggle |
| `/applications` | Authenticated loan application CRUD, search/filtering, atomic `FR-YYYY-XXXXXX` IDs, audit logs |
| `/dashboard` | MongoDB aggregation KPIs, monthly trends, status distribution, recent records |
| `/assessments` | XGBoost default-risk scoring, immutable versioned history, global & local TreeSHAP explanations |
| `/knowledge` | Authenticated PDF upload to GridFS, offline OCR + Gemini embeddings, atomic generation replacement, `$vectorSearch` retrieval, reprocess & delete |
| `/assistant` | Conversation CRUD, idempotent message persistence (`Idempotency-Key`), LangGraph + Gemini 2.5 Flash Q&A |
| `/internal/assistant` | Internal service-to-service endpoints protected by `INTERNAL_SERVICE_SECRET` |
| `/reports` | Credit risk PDF reports, credit memos (GridFS-backed), formula-injection-safe CSV exports |

Navigate to **Settings** in the app to run live readiness checks against all backend, ML, and assistant services.

---

## Running Tests & Builds

```bash
# Backend integration & unit tests (isolated MongoDB test database — never touches finrisk_ai)
cd backend && npm test

# Frontend unit tests (Vitest + React Testing Library) & production build
cd frontend && npm test && npm run build

# ML service tests (XGBoost + TreeSHAP)
cd ml-service && .venv/bin/python -m pytest tests -v     # Windows: .\.venv\Scripts\python.exe

# Assistant service tests (LangGraph, citations, prompt-injection guards)
cd assistant-service && .venv/bin/python -m pytest tests -v
```

---

## Production Security & Deployment Notes

- **Cookies & HTTPS:** Auth JWTs are stored exclusively in an HTTP-only cookie (`finrisk_auth`, `httpOnly: true`, `sameSite: 'lax'`, `secure: true` when `NODE_ENV=production`) — never in `localStorage` or `sessionStorage`. Serve behind HTTPS in production. If deploying frontend and backend on **different** domains, route `/api/` through a same-origin reverse proxy (as `frontend/nginx.conf` does in Docker) so `SameSite=Lax` cookies work seamlessly in all browsers.
- **No Automatic Migrations:** `npm run migrate:chunk-indexes` must be executed explicitly with `--dry-run` first when upgrading existing databases.
- **Scanned PDF OCR:** Offline `tesseract.js` OCR requires no system binaries and is capped at `RAG_MAX_OCR_PAGES` (default `60`) to protect memory/CPU; large scanned PDFs may take longer on small containers.
- **Backend Dependency Status:** `backend/package.json` applies `"overrides": { "mongodb": "6.22.0" }` under `mongoose@8.9.5`; remaining transitive `mongodb` advisories requiring a breaking upgrade to `mongoose@9.x` are tracked in [docs/PRODUCTION_READINESS.md](./docs/PRODUCTION_READINESS.md).
- **Secrets Safety:** Never commit `.env` files or embed secrets in Docker build args (`VITE_*` variables are baked into the client bundle — keep them public-only).
- **Response Mode:** The AI Assistant returns complete, citation-verified JSON (no token streaming).

---

## Documentation

- [Deployment & Containerization](./docs/DEPLOYMENT.md)
- [MongoDB Atlas Vector Search Setup](./docs/ATLAS_VECTOR_SEARCH.md)
- [Production Readiness & Known Limits](./docs/PRODUCTION_READINESS.md)
- [Security Hardening](./docs/SECURITY_HARDENING.md)
- [System Architecture](./docs/ARCHITECTURE.md)
- [Backend API Reference](./docs/BACKEND_API.md)
- [RAG API & Ingestion](./docs/RAG_API.md) · [Document Ingestion](./docs/DOCUMENT_INGESTION.md)
- [AI Assistant API](./docs/ASSISTANT_API.md) · [LangGraph Workflow](./docs/LANGGRAPH_WORKFLOW.md)
- [Reporting & Compliance](./docs/REPORTING_AND_COMPLIANCE.md)
- [CI/CD Pipeline](./docs/CI_CD.md) · [Testing Strategy](./docs/TESTING_STRATEGY.md)
- [Demo Guide](./docs/DEMO_GUIDE.md)
