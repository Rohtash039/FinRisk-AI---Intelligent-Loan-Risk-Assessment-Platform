# Backend Models Architecture

MongoDB Atlas is connected via Mongoose (`src/config/database.js`).
All core application, ML risk-assessment, RAG, assistant, and compliance reporting schemas listed below are **Active**.

## Mongoose Collections

| File | Collection | Purpose | Status |
| :--- | :--- | :--- | :--- |
| `User.js` | `users` | Analyst and admin accounts, role-based access control, bcrypt password hashing | **Active** |
| `Counter.js` | `counters` | Atomic yearly sequence counters for unique `FR-YYYY-XXXXXX` IDs | **Active** |
| `LoanApplication.js` | `loan_applications` | Borrower loan intake data (PII separated from ML features), status workflow, soft-delete flags | **Active** |
| `AuditLog.js` | `audit_logs` | Immutable non-PII trail for application creation, updates, deletions, and status changes | **Active** |
| `RiskAssessment.js` | `risk_assessments` | Immutable versioned ML prediction history, model version, non-PII feature snapshot, TreeSHAP attributions | **Active** |
| `KnowledgeDocument.js` | `knowledge_documents` | Uploaded financial PDF metadata, SHA-256 hash, GridFS reference, processing lifecycle | **Active** |
| `DocumentChunk.js` | `document_chunks` | Page-aware text chunks, `embedding` vector array, `embeddingModel`, citation metadata for **MongoDB Atlas Vector Search** | **Active** |
| `Conversation.js` | `conversations` | User-isolated AI assistant conversations, bounded history messages, verified citations, risk context summaries | **Active** |
| `Report.js` | `reports` | Compliance PDF metadata, private `compliance_reports` GridFS references, audit status | **Active** |

## Conventions for Future Models

- Use ES module exports and explicit `collection` names with `{ timestamps: true }`.
- Reference parent entities with `mongoose.Schema.Types.ObjectId` and indexed foreign keys (`applicationId`, `documentId`, `createdBy`).
- For `DocumentChunk`, store `embeddingModel` alongside the `embedding` numeric array so re-indexing is deterministic if the Gemini embedding model changes.
- Create the Atlas Vector Search index directly in MongoDB Atlas (never fabricate a mock vector index in code).
- Keep all database access behind `src/services/` rather than calling models directly inside route handlers.
