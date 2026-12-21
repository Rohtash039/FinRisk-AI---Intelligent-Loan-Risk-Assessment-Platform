# FinRisk AI — RAG Knowledge Base API (`/api/v1/knowledge`)

All endpoints require an authenticated HTTP-only JWT cookie (`finrisk_auth`). Client-supplied `ownerId` values are never accepted.

| Method | Path | Access | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/knowledge/status` | Authenticated | Live readiness (`geminiConfigured`, `embeddingModel`, `embeddingDimension`, `vectorIndex`, required Atlas JSON definition). |
| `POST` | `/api/v1/knowledge/documents` | Authenticated (rate limited) | Multipart PDF upload (`file`, optional `title`, `category`). Validates, stores privately in GridFS, extracts page-by-page, chunks, embeds, persists chunks. Returns `201` on ready, `200` on duplicate (`duplicate: true`), `422` if extraction/embedding failed. |
| `GET` | `/api/v1/knowledge/documents` | Analyst (own) / Admin (all) | Paginated document listing (`?page=`, `?limit=`, `?status=`, `?category=`). |
| `GET` | `/api/v1/knowledge/documents/:id` | Owner / Admin | Document metadata and processing status. |
| `GET` | `/api/v1/knowledge/documents/:id/download` | Owner / Admin | Streams original private PDF from GridFS (`Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`). |
| `POST` | `/api/v1/knowledge/documents/:id/reprocess` | Owner / Admin (rate limited) | Re-runs extraction, chunking, and embedding from stored GridFS PDF safely. |
| `DELETE` | `/api/v1/knowledge/documents/:id` | Owner / Admin (rate limited) | Marks `deleting`, deletes all chunks, deletes GridFS binary, removes document record, writes audit event. |
| `POST` | `/api/v1/knowledge/search` | Authenticated (rate limited) | Semantic retrieval via Gemini query embedding + MongoDB Atlas `$vectorSearch`. No LLM answer generation. |

### `POST /api/v1/knowledge/search` Contract

Request:
```json
{
  "query": "minimum credit score policy for business loans",
  "topK": 5,
  "documentId": "<optional MongoDB ObjectId>"
}
```

Response (`200 OK`):
```json
{
  "success": true,
  "data": {
    "query": "minimum credit score policy for business loans",
    "topK": 5,
    "embeddingModel": "gemini-embedding-001",
    "embeddingDimension": 768,
    "indexName": "finrisk_document_chunks_vector_index",
    "results": [
      {
        "chunkId": "KD-2026-000001-C0001",
        "documentRef": "...",
        "documentId": "KD-2026-000001",
        "documentTitle": "Internal Credit Policy",
        "sourceFilename": "credit_policy.pdf",
        "category": "credit_risk_policy",
        "pageStart": 1,
        "pageEnd": 1,
        "chunkIndex": 0,
        "sectionTitle": "1. UNDERWRITING POLICY",
        "text": "...",
        "score": 0.874321
      }
    ]
  }
}
```

Error states:
- `400` — Invalid query length, invalid `topK`, invalid `documentId`, invalid PDF extension/MIME/signature, malformed PDF.
- `401` — Unauthenticated.
- `404` — Document not found / unauthorized cross-user access, OR no matching passages found.
- `409` — Duplicate file exists in non-ready or differing config state.
- `413` — PDF exceeds `RAG_MAX_PDF_MB`.
- `422` — Scanned/image-only PDF (OCR unsupported), encrypted PDF, or processing failed (e.g., missing `GEMINI_API_KEY`).
- `503` — `GEMINI_API_KEY` not configured, or Atlas Vector Search index missing/unready.
