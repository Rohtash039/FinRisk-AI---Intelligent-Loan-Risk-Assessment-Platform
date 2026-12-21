# FinRisk AI — LangGraph Workflow Specification

The compiled graph in `assistant-service/app/graph/workflow.py` uses an explicit `StateGraph(AssistantState)` with bounded tool execution (`MAX_TOOL_CALLS = 3`) and configurable `recursion_limit`.

## Typed State (`AssistantState`)

Defined in `assistant-service/app/graph/state.py`:

- Identity & scope: `conversation_id`, `user_id`, `user_role`, `application_id_hint`, `document_id_filter`
- Conversation inputs: `user_query`, `conversation_history` (bounded)
- Routing metadata: `intent`, `search_query`, `needs_policy_evidence`, `needs_risk_assessment`
- Evidence & tools: `retrieved_chunks`, `risk_assessment_context`, `tool_results`, `tool_call_count`, `used_retrieval`, `used_risk_tools`
- Generation & safety: `assembled_context`, `draft_answer`, `citations`, `evidence_sufficient`, `evidence_status`, `validation_status`, `suggested_follow_ups`, `final_answer`, `error_state`

No API keys, JWTs, or applicant PII (name/email/phone) are stored in graph state.

## Graph Nodes

1. **`input_validation`**: Rejects empty/oversized queries, checks `detect_prompt_injection()`, and extracts explicit `FR-YYYY-XXXXXX` IDs. Blocked inputs route directly to `finalize_response` without invoking Gemini or tools.
2. **`intent_classification`**: Calls Gemini 2.5 Flash with `response_schema=IntentClassificationResult` to classify into:
   - `financial_policy_question`
   - `document_question`
   - `loan_risk_explanation`
   - `loan_assessment_lookup`
   - `general_financial_question`
   - `unsupported_request` (short-circuits to `finalize_response`)
3. **`retrieve_documents`**: Calls allowlisted `POST /api/v1/internal/assistant/retrieve` (Phase 5 Atlas `$vectorSearch`). Wraps and flags embedded instructions inside chunks as untrusted data.
4. **`fetch_risk_assessment`**: Calls allowlisted `POST /api/v1/internal/assistant/assessment-context` (read-only Phase 4 `RiskAssessment` + TreeSHAP, non-PII).
5. **`assemble_context`**: Builds bounded XML-delimited context blocks (`<recent_conversation>`, `<untrusted_document_evidence>`, `<persisted_risk_assessment>`) capped at `assistant_max_context_chars`.
6. **`generate_answer`**:
   - Fails closed honestly (skipping LLM synthesis) when policy/document intents retrieve zero chunks or when assessment intents find no authorized persisted record.
   - Otherwise calls Gemini 2.5 Flash with `response_schema=GeneratedAnswerDraft` (`temperature=0.1`).
7. **`validate_answer`**:
   - Runs `scrub_secret_patterns()` to redact leaked API-key or bearer-token patterns.
   - Verifies every cited `chunkId` against actually retrieved chunks, stripping hallucinated IDs (`stripped_N_invalid_citations`).
   - Assigns honest `evidence_status`: `grounded`, `assessment_backed`, `general_explanation`, `insufficient_evidence`, `blocked`, `unsupported`, or `error`.
8. **`finalize_response`**: Ensures complete structured fields for `AssistantChatResponse`.

## Routing Summary

- `START -> input_validation`
  - Error/blocked → `finalize_response`
  - Valid → `intent_classification`
- `intent_classification`
  - `unsupported_request` / error → `finalize_response`
  - `needs_policy_evidence` → `retrieve_documents` (which conditionally chains into `fetch_risk_assessment` when `needs_risk_assessment` is also true)
  - `needs_risk_assessment` only → `fetch_risk_assessment`
  - Otherwise → `assemble_context`
- `fetch_risk_assessment -> assemble_context -> generate_answer -> validate_answer -> finalize_response -> END`
