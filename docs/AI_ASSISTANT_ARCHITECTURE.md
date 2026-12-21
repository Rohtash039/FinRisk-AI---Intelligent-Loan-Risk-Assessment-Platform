# FinRisk AI — AI Financial Assistant Architecture (Phase 6)

## Design Overview

Phase 6 keeps the existing Node.js Express API (`backend/`, port `:5000`) as the sole authenticated application gateway and MongoDB Atlas owner, while introducing a minimal, **stateless** Python FastAPI orchestration service (`assistant-service/`, port `:8001`) dedicated exclusively to **LangGraph** and **Gemini 2.5 Flash** (`google-genai`).

### Why This Boundary

- **Zero duplicate MongoDB / GridFS / embedding code:** All document storage, `gemini-embedding-001` (`768` dims), Atlas `$vectorSearch` (`finrisk_document_chunks_vector_index`), and `RiskAssessment` queries stay inside Express.
- **Zero ML service coupling:** `ml-service/` (`xgboost v1.0.0` + TreeSHAP) remains untouched on `:8000`.
- **Single security perimeter:** Browsers communicate only with Express using HTTP-only JWT cookies. Express strips client-supplied `userId`/`userRole`/`history`, injects the verified user identity from `req.user`, and authenticates to `assistant-service` using a shared secret (`INTERNAL_SERVICE_SECRET` via `X-Internal-Service-Token`, verified with constant-time comparison).

## Architecture Flow

```text
React Frontend (AssistantPage.jsx, :5173)
  │ HTTP-only JWT Cookie (finrisk_auth)
  ▼
Express Backend (backend/, :5000)
  ├── Authenticate JWT, rate-limit, enforce conversation ownership
  ├── Load bounded history from MongoDB `conversations` collection
  ├── POST :8001/chat  (X-Internal-Service-Token + verified userId/userRole)
  │     ▼
  │   LangGraph Assistant Service (assistant-service/, :8001)
  │     ├── Input validation & prompt-injection guard
  │     ├── Gemini 2.5 Flash structured intent classification
  │     ├── Allowlisted read-only callbacks to Express (:5000)
  │     │     ├── POST /api/v1/internal/assistant/retrieve
  │     │     │     └── Reuses Phase 5 gemini-embedding-001 + Atlas $vectorSearch
  │     │     └── POST /api/v1/internal/assistant/assessment-context
  │     │           └── Read-only Phase 4 RiskAssessment + TreeSHAP (non-PII)
  │     ├── Gemini 2.5 Flash grounded structured answer synthesis
  │     └── Deterministic citation verification & secret scrubbing
  ├── Persist user + assistant messages & verified citations in MongoDB Atlas
  └── Record non-PII `assistant.chatted` event in `audit_logs`
```

## Model & Infrastructure Versions

| Component | Version / Configuration |
| :--- | :--- |
| Generation Model | `gemini-2.5-flash` (via `google-genai 2.34.0`) |
| Orchestration | `langgraph 1.3.5` (`StateGraph`) |
| Embeddings (unchanged from Phase 5) | `gemini-embedding-001`, `768` dimensions |
| Vector Search Index (unchanged) | `finrisk_document_chunks_vector_index` on `finrisk_ai.document_chunks` |
| Credit Risk Model (unchanged) | `xgboost v1.0.0` (Isotonic calibrated, threshold `0.2252`) |
| Explainability (unchanged) | `TreeSHAP` (`shap 0.54.1`, uncalibrated log-odds margin, `baseValue: 0.001883`) |
| Conversation Persistence | MongoDB Atlas `conversations` collection (`CV-YYYY-XXXXXX`) |

## Known Limitations

- **No token streaming:** `POST /api/v1/assistant/chat` returns a complete validated JSON response after citation checks finish; the UI accurately displays a non-streaming progress state.
- **Transient upstream Gemini spikes:** `GeminiClient` performs up to 2 bounded exponential-backoff retries (`0.7s`, `1.6s`) for transient `5xx`/`429` errors; prolonged outages return an explicit error status rather than fabricated text.
- **Read-only assessment lookups:** The assistant never runs a new XGBoost prediction silently inside chat.
