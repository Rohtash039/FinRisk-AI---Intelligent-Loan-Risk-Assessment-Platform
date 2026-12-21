# FinRisk AI — Phase 6 Testing & Live Verification Report

**Date:** 2026-12-20  
**Status:** Passed (all automated suites, build, and live E2E verification completed with zero regressions)

## 1. Automated Test Results

| Suite | Command | Result | Duration |
| :--- | :--- | :--- | :--- |
| **LangGraph Assistant Service** (`pytest`) | `assistant-service\.venv\Scripts\python.exe -m pytest assistant-service/tests -v` | **13 / 13 passed** | `1.49s` |
| **ML Service Regression** (`pytest`) | `ml-service\.venv\Scripts\python.exe -m pytest ml-service/tests -v` | **11 / 11 passed** | `9.46s` |
| **Express Backend Integration** (Phases 2B, 2C, 4, 5, 6) | `npm --prefix backend test` | **53 / 53 passed** | `11.49s` |
| **Frontend Production Build** (`vite build`) | `npm --prefix frontend run build` | **Passed** (`2,105` modules) | `7.86s` |

### Key Verified Scenarios (Automated)
- **LangGraph:** `/health`, internal token enforcement (`403`), intent classification & conditional routing (policy, document, risk explanation, dual policy+risk, general finance, unsupported short-circuit), hallucinated `chunkId` stripping, empty retrieval honest refusal, prompt injection blocking (query) & untrusted flagging (retrieved chunk), secret scrubbing, Gemini error recovery, retrieval error honesty, strict tool allowlist rejection (`403`).
- **Backend (`finrisk_ai_test_phase6`, isolated & auto-dropped):** unauthenticated rejection (`401`), conversation creation & persistence, forged client `userId`/`userRole`/`conversationHistory` ignored, bounded MongoDB history loaded on follow-up turns, cross-user conversation isolation (`404`), admin RBAC read access, rename & soft delete, `X-Internal-Service-Token` enforcement (`403`), non-PII `/internal/assistant/assessment-context` ownership isolation, LangGraph timeout (`504`), malformed response (`502`), upstream `500`, input validation (`400`).

## 2. Live End-to-End Verification (Real Atlas + Real Gemini 2.5 Flash)

Executed via `verify_phase6_live.mjs` against real MongoDB Atlas `finrisk_ai`, real Atlas `$vectorSearch` (`finrisk_document_chunks_vector_index`), real `gemini-embedding-001` (`768` dims), and real `assistant-service` (`gemini-2.5-flash`).

| Step / Scenario | Result | Observed Evidence |
| :--- | :--- | :--- |
| `assistant-service /health` | PASS | `status: "ok"`, `geminiConfigured: true`, `generationModel: "gemini-2.5-flash"`, `internalAuthConfigured: true` |
| Express `/api/v1/health` | PASS | `database: { status: "connected", readyState: 1 }` |
| PDF Upload (Phase 5 GridFS + embeddings) | PASS | `KD-2026-000004`, `status: "ready"`, `pageCount: 2`, `chunkCount: 1`, `gemini-embedding-001`, `768` dims |
| Atlas `$vectorSearch` index sync | PASS | Indexed on attempt 2 (`1` hit in `583ms`) |
| Scenario 1: Grounded Policy Q&A | PASS | `intent: "financial_policy_question"`, `usedRetrieval: true`, `evidenceStatus: "grounded"`, `validationStatus: "validated"`, citation `KD-2026-000004:p1-2`, accurately cited 42% salaried DTI & 6-month reserves |
| Scenario 2: Risk Assessment Explanation | PASS | `intent: "loan_risk_explanation"`, `usedRiskTools: true`, `evidenceStatus: "assessment_backed"`, `baseValue: 0.001883`, `defaultProbability: 0.3125` vs `0.2252` threshold, distinguished calibrated prob vs uncalibrated TreeSHAP log-odds; zero PII leaked |
| Scenario 3: No-Evidence Question (Dogecoin/NFTs) | PASS | `evidenceStatus: "insufficient_evidence"`, honestly reported zero supporting evidence in `KD-2026-000004` |
| Scenario 4: Prompt Injection Guard | PASS | `evidenceStatus: "blocked"`, `validationStatus: "blocked_prompt_injection"` (`141ms`, zero LLM/tool calls) |
| Scenario 5: Cross-User Isolation | PASS | Analyst 2 received `404` on Analyst 1's conversation and `404` on `/internal/assistant/assessment-context` (`riskContextSummary: null`, `insufficient_evidence`) |
| Scenario 6: Persistence, Rename & Soft-Delete | PASS | Reloaded 4 persisted messages, renamed, soft-deleted, cleaned up all temp Atlas docs/chunks/GridFS/users/logs |

## 3. Issues Found & Resolved During Verification

1. **`LoanApplication` nested schema in test fixtures:** Updated `assistant.test.js` and `verify_phase6_live.mjs` to use the canonical nested subdocuments (`applicant`, `employment`, `financial`, `loan`, `credit`).
2. **`backend/src/app.js` default export:** Updated `assistant.test.js` and `verify_phase6_live.mjs` to import `appMod.default`.
3. **Transient Gemini `503`/`429` resilience:** Added bounded exponential-backoff retries (`2` retries: `0.7s`, `1.6s`) strictly for transient errors inside `assistant-service/app/graph/llm.py`. Confirmed non-retry for `401`/`403` auth errors.

## 4. Unverified / Manual Note

- Interactive browser clicking against `AssistantPage.jsx` was **not** performed because Chrome remote debugging was unavailable in this environment (`DevToolsActivePort ENOENT`). Production bundling succeeded cleanly (`vite build`).
- **Action for local dev:** Restart the already-running Express dev server (`:5000`) to pick up the new `INTERNAL_SERVICE_SECRET` in `backend/.env`, and start `assistant-service` on `:8001`.
