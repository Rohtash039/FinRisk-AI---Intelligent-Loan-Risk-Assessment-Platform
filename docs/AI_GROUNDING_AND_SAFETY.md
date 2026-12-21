# FinRisk AI — AI Grounding, Safety & Prompt-Injection Controls

## Grounding Guarantees

1. **Retrieval-only policy claims:** Policy and document questions query real MongoDB Atlas `$vectorSearch` via Phase 5 `searchKnowledgeBase()`. Zero local cosine fallback is permitted.
2. **Fail-closed on missing evidence:** When zero document chunks match or no authorized persisted `RiskAssessment` exists, LangGraph skips synthesis and returns `evidenceStatus: "insufficient_evidence"` with an honest limitation message.
3. **Deterministic citation verification:** Every `chunkId` proposed by Gemini is matched against the in-memory set of chunks actually retrieved in that turn. Hallucinated chunk IDs are stripped and recorded in `validationStatus` (`stripped_N_invalid_citations`).
4. **Calibrated Probability vs. TreeSHAP Clarity:** Both system prompts (`ANSWER_SYSTEM_PROMPT`) and the UI `RiskContextCard` explicitly distinguish Isotonic-calibrated `defaultProbability` from uncalibrated XGBoost TreeSHAP log-odds contributions (`baseValue`, `uncalibratedMargin`, `uncalibratedProbability`).
5. **No silent scoring or approvals:** The assistant cannot approve/reject loans or trigger new ML predictions.

## Prompt-Injection & Security Controls

| Threat | Control Implemented |
| :--- | :--- |
| Prompt injection in user prompt | `detect_prompt_injection()` blocks override/key-exfiltration patterns before calling Gemini (`evidenceStatus: "blocked"`, `validationStatus: "blocked_prompt_injection"`). |
| Embedded instructions in uploaded PDFs | Chunks are wrapped inside `<untrusted_document_evidence>` XML tags and screened with `injectionFlag`; system prompts treat document content strictly as untrusted data. |
| Secret leakage in model output | `scrub_secret_patterns()` redacts API keys (`AIza...`), bearer tokens, and secret-like strings before returning answers (`redacted_secret_pattern`). |
| Arbitrary tool execution | `ExpressToolClient.ALLOWED_PATHS` strictly allowlists only `/internal/assistant/retrieve` and `/internal/assistant/assessment-context`. |
| Unbounded loops / runaway calls | `MAX_TOOL_CALLS = 3` and `recursion_limit` enforced on `compiled_graph.invoke()`. |
| Forged user identity / role | Express ignores client `userId`, `userRole`, and `conversationHistory`, passing only authenticated `req.user` values. |
| Service-to-service spoofing | Constant-time `crypto.timingSafeEqual` / `hmac.compare_digest` verification of `X-Internal-Service-Token` on both Express internal routes and Python `/chat`. |
| Applicant PII leakage | `/internal/assistant/assessment-context` strips applicant name, email, and phone number before returning model features and SHAP attributions. |
| Abuse / cost spikes | `assistantChatRateLimiter` (30 req / 5 min in non-test environments) on `POST /api/v1/assistant/chat`. |
