# FinRisk AI — Deployment & Containerization Guide

## Services & Ports

| Service | Container Image | Internal Port | External Exposure |
| :--- | :--- | :--- | :--- |
| `frontend` | `finrisk-ai/frontend:latest` (multi-stage Node 22 → `nginx-unprivileged`) | `8080` | `${FRONTEND_PORT:-8080}:8080` |
| `backend` | `finrisk-ai/backend:latest` (multi-stage Node 22 alpine, user `node`) | `5000` | Internal network only (proxied via nginx `/api/`) |
| `ml-service` | `finrisk-ai/ml-service:latest` (Python 3.12 slim, user `appuser`) | `8000` | Internal network only |
| `assistant-service` | `finrisk-ai/assistant-service:latest` (Python 3.12 slim, user `appuser`) | `8001` | Internal network only |

MongoDB Atlas is external and never exposed as a local container port.

## Required Environment Variables

Provide secrets exclusively through a local `.env` file (or secret manager in production — never commit secrets or embed them in Docker images):

- `MONGODB_URI` (MongoDB Atlas TLS connection string)
- `MONGODB_DB_NAME` (default `finrisk_ai`)
- `MONGODB_VECTOR_INDEX_NAME` (`finrisk_document_chunks_vector_index`)
- `JWT_SECRET` (32+ char random secret)
- `INTERNAL_SERVICE_SECRET` (shared 64-char hex secret between `backend` and `assistant-service`)
- `GEMINI_API_KEY` (used for `gemini-embedding-001` and `gemini-2.5-flash`)
- `FRONTEND_URL` / `CORS_ORIGINS` (matching your deployed HTTPS origin)

## Local Container Startup

```powershell
cd A:\ML\FintechAI

# Validate Compose syntax without starting containers
docker compose --env-file backend\.env config --quiet

# Build and start the full stack
docker compose --env-file backend\.env up --build -d

# Inspect health checks
docker compose --env-file backend\.env ps
```

## Notes on Production Deployment

- Terminate TLS at your reverse proxy / load balancer and set `NODE_ENV=production` so HTTP-only cookies emit `Secure`.
- `ml-service/models/v1.0.0/` is bundled read-only into `ml-service` (ensure model artifacts exist locally before `docker build`).
- Never run destructive database migrations automatically on container startup.
- **Live verification (2026-12-20):** All 4 images built cleanly (`finrisk-ai/ml-service`, `finrisk-ai/assistant-service`, `finrisk-ai/backend`, `finrisk-ai/frontend`), all 4 containers started **healthy**, `http://localhost:8080/` returned `HTTP 200`, and `http://localhost:8080/api/v1/health/ready` returned `overallStatus: "ready"` (`database: connected`, `mlService: ready`, `assistantService: ready` with `internalAuthConfigured: true` & `geminiConfigured: true`).
