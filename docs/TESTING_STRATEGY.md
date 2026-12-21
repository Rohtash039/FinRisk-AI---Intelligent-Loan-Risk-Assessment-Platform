# FinRisk AI — Testing Strategy

## Test Pyramid & Actual Suites

| Layer | Framework | Command | Latest Result | Scope |
| :--- | :--- | :--- | :--- | :--- |
| **Frontend Unit/UI** | Vitest 3 + React Testing Library + `user-event` (`jsdom`) | `npm --prefix frontend test` | **11 / 11 passed** (`4` files) | `AuthContext`, `ProtectedRoute`, `OverviewPage`, `LoanApplicationForm`, `ShapContributionChart`, `KnowledgeBasePage`, `AssistantPage` (citations + risk context), `ReportsPage` |
| **Backend Integration** | Node.js Test Runner + Supertest + Isolated MongoDB Atlas DBs | `npm --prefix backend test` | **61 / 61 passed** (`6` suites) | Phases 2B (Auth/RBAC), 2C (Applications/Dashboard), 4 (Assessments/ML/SHAP), 5 (RAG/PDF/GridFS/Vector Search), 6 (Assistant/Conversations/Internal Auth), 7 (Reports/PDF/CSV/Correlation IDs/Readiness) |
| **ML Service** | Pytest + FastAPI TestClient | `ml-service\.venv\Scripts\python.exe -m pytest ml-service/tests -v` | **11 / 11 passed** | Target mapping, leakage guard, preprocessing, chronological split, `xgboost v1.0.0` loading, missing artifact `503`, TreeSHAP additivity & validation |
| **Assistant Service** | Pytest + FastAPI TestClient | `assistant-service\.venv\Scripts\python.exe -m pytest assistant-service/tests -v` | **13 / 13 passed** | 8-node LangGraph routing, citation stripping, prompt injection blocking, secret scrubbing, tool allowlist, internal auth `403`, error recovery |

## Isolation Principles

- **Frontend unit tests** mock network boundaries only — they verify UI state transitions, validation, empty/error states, and accessibility without claiming live external integration.
- **Backend integration tests** run against dedicated isolated MongoDB Atlas databases (`finrisk_ai_test_phase2b`, `finrisk_ai_test_phase2c`, `finrisk_ai_test_phase4`, `finrisk_ai_test_phase5`, `finrisk_ai_test_phase6`, `finrisk_ai_test_phase7`) that are dropped automatically in `after()` hooks. Dev records in `finrisk_ai` are never modified.
- **ML tests** never retrain the production `ml-service/models/v1.0.0/` artifact.
- **Live E2E verification** was executed separately in Phase 5 and Phase 6 against real Gemini APIs and real Atlas Vector Search.
