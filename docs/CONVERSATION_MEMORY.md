# FinRisk AI — Conversation Memory & Isolation

Phase 6 persists assistant history in the MongoDB Atlas `conversations` collection (`backend/src/models/Conversation.js`).

## Schema

- `conversationId`: Unique human-readable sequence (`CV-YYYY-XXXXXX`) generated atomically via `Counter`.
- `ownerId`: `ObjectId` ref to `User` (indexed).
- `title`: User-editable summary title (auto-derived from first message, max 120 chars).
- `messages[]`: Embedded array containing:
  - `role`: `'user' | 'assistant'`
  - `content`: Message text (max 12,000 chars)
  - `citations[]`: Verified document metadata (`chunkId`, `documentId`, `documentTitle`, `sourceFilename`, `pageStart`, `pageEnd`, `sectionTitle`, `score`, `excerpt`)
  - `intent`, `evidenceStatus`, `validationStatus`, `usedRetrieval`, `usedRiskTools`, `suggestedFollowUps`, `riskContextSummary`, `model`, `createdAt`
- `messageCount`, `lastMessageAt`
- Soft delete flags: `isDeleted`, `deletedAt`

Indexes: unique `conversationId`, `ownerId`, `lastMessageAt`, `isDeleted`, compound `{ ownerId: 1, isDeleted: 1, lastMessageAt: -1 }`.

## Isolation & Bounded History Rules

- **Strict server-side loading:** Express ignores any client-supplied `conversationHistory`, `userId`, or `userRole`. Only the latest `ASSISTANT_MAX_HISTORY_MESSAGES` (default `10`) turns from the authorized MongoDB document are forwarded to LangGraph.
- **Ownership scoping:** Analysts can list, inspect, rename, append to, and soft-delete only conversations where `ownerId === req.user._id`. Cross-user lookups return `404`.
- **Admin visibility:** Admins follow the existing FinRisk AI RBAC policy (`isDeleted: false`).
- **Soft deletion:** `DELETE /api/v1/assistant/conversations/:id` sets `isDeleted: true` and `deletedAt`, immediately excluding the thread from queries.
- **Audit trail:** Chat turns record non-PII `assistant.chatted` events in `audit_logs` (`targetType: 'Conversation'`, storing intent, `evidenceStatus`, tool flags, and citation count — never raw message text or secrets).
