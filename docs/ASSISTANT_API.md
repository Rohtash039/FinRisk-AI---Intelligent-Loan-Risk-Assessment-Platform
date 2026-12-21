# FinRisk AI — Assistant API Reference (Phase 6)

All public endpoints are mounted under `/api/v1/assistant` and require the authenticated HTTP-only JWT cookie (`finrisk_auth`).

## Public Authenticated Endpoints

### `POST /api/v1/assistant/chat`
Rate-limited (`30 / 5 min`). Creates or continues a user-owned conversation.

**Request body:**
```json
{
  "query": "What is the maximum debt-to-income ratio in our underwriting policy?",
  "conversationId": "67f...optional MongoDB ObjectId...",
  "applicationIdHint": "FR-2026-000001",
  "documentIdFilter": "67f...optional KnowledgeDocument ObjectId..."
}
```
Client-supplied `userId`, `userRole`, and `conversationHistory` are strictly ignored.

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "conversation": {
      "id": "...",
      "conversationId": "CV-2026-000001",
      "title": "What is the maximum debt-to-income ratio...",
      "messageCount": 2,
      "lastMessageAt": "2026-12-19T21:48:58.849Z"
    },
    "userMessage": { "id": "...", "role": "user", "content": "...", "createdAt": "..." },
    "assistantMessage": {
      "id": "...",
      "role": "assistant",
      "content": "...",
      "citations": [
        {
          "chunkId": "KD-2026-000004_c0",
          "documentId": "KD-2026-000004",
          "documentTitle": "FinRisk Underwriting Guideline 2026",
          "sourceFilename": "phase6_underwriting_policy.pdf",
          "pageStart": 1,
          "pageEnd": 2,
          "sectionTitle": "...",
          "score": 0.85,
          "excerpt": "..."
        }
      ],
      "intent": "financial_policy_question",
      "evidenceStatus": "grounded",
      "validationStatus": "validated",
      "usedRetrieval": true,
      "usedRiskTools": false,
      "suggestedFollowUps": [],
      "riskContextSummary": null,
      "model": "gemini-2.5-flash",
      "createdAt": "..."
    }
  }
}
```

**Error Codes:** `400` validation error, `401` unauthenticated, `404` unknown/unauthorized `conversationId`, `429` rate limit, `502` malformed upstream response, `503` assistant-service unavailable / unconfigured, `504` assistant-service timeout.

### `GET /api/v1/assistant/conversations`
Query params: `page` (default `1`), `limit` (default `25`, max `50`). Returns conversations owned by the analyst (or all non-deleted for admins).

### `GET /api/v1/assistant/conversations/:id`
Returns full conversation detail including persisted `messages[]`, `citations[]`, and `riskContextSummary`. Cross-user access returns `404`.

### `PATCH /api/v1/assistant/conversations/:id`
Body: `{ "title": "Updated title" }` (1–120 chars). Enforces ownership.

### `DELETE /api/v1/assistant/conversations/:id`
Soft-deletes the conversation (`isDeleted: true`, `deletedAt`). Enforces ownership.

---

## Internal Service-to-Service Endpoints

Protected exclusively by `X-Internal-Service-Token` (`INTERNAL_SERVICE_SECRET`, constant-time check). Not exposed for browser calls.

| Service | Method & Path | Purpose |
| :--- | :--- | :--- |
| Express (`:5000`) | `POST /api/v1/internal/assistant/retrieve` | Delegates to Phase 5 `searchKnowledgeBase()` (Atlas `$vectorSearch`) |
| Express (`:5000`) | `POST /api/v1/internal/assistant/assessment-context` | Returns non-PII persisted Phase 4 `RiskAssessment` + TreeSHAP |
| Assistant (`:8001`) | `GET /health` | Service readiness (`geminiConfigured`, `generationModel`, `internalAuthConfigured`) |
| Assistant (`:8001`) | `POST /chat` | Executes compiled LangGraph `StateGraph` |
