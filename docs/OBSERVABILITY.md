# FinRisk AI — Observability, Structured Logging & Health Probes

## Structured JSON Logging

- **Express (`backend/src/utils/logger.js`):** Emits single-line JSON entries containing `timestamp`, `level`, `service` (`finrisk-backend`), `environment`, `requestId`, `method`, `path` (query string stripped), `statusCode`, `durationMs`, and redacted error details.
- **ML Service (`ml-service/app/main.py`):** HTTP middleware echoes `X-Request-ID` and emits structured JSON logs (`service: "finrisk-ml-service"`).
- **Assistant Service (`assistant-service/app/main.py`):** HTTP middleware echoes `X-Request-ID` and emits structured JSON logs (`service: "finrisk-assistant-service"`).

## Correlation ID Propagation

1. Express `requestLogger` accepts a safe inbound `X-Request-ID` (`[a-zA-Z0-9._-]{4,80}`) or generates a UUIDv4.
2. Express returns `X-Request-ID` on every HTTP response and includes it in error payloads.
3. `mlClient.js` and `assistantService.js` forward `X-Request-ID` on outbound service-to-service HTTP calls.

## Health vs. Readiness Endpoints

| Endpoint | Service | Behavior |
| :--- | :--- | :--- |
| `GET /api/v1/health/live` | Backend | Process liveness only (`200 { status: "alive" }`). Used by container `HEALTHCHECK`. |
| `GET /api/v1/health` | Backend | Backward-compatible DB health check (`200` when MongoDB Atlas connected, `503` when disconnected). |
| `GET /api/v1/health/ready` | Backend | Full dependency probe reporting MongoDB Atlas (required), ML `/ready` (optional), and Assistant `/health` (optional) with latency and `overallStatus` (`ready` / `degraded` / `unavailable`). |
| `GET /health` & `GET /ready` | ML Service | Process liveness vs. `xgboost v1.0.0` artifact readiness. |
| `GET /health` | Assistant Service | Process health + `geminiConfigured`, `generationModel`, `internalAuthConfigured`. |

## Strict Log Redaction

Never logged: passwords, JWTs, `INTERNAL_SERVICE_SECRET`, `GEMINI_API_KEY`, `MONGODB_URI`, raw uploaded PDF text, query strings, or applicant contact PII.
