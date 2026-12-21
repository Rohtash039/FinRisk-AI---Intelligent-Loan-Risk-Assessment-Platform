# FinRisk AI — Phase 5 Testing & Integration Report

**Date:** 2026-12-20

---

## 1. Automated Test Results

### Node.js Backend (`npm --prefix backend test`)
- **Result:** **`43 passed, 0 failed, 0 warnings`** (`9.70s`) across 4 isolated MongoDB Atlas test databases (`finrisk_ai_test_phase2b`, `finrisk_ai_test_phase2c`, `finrisk_ai_test_phase4`, `finrisk_ai_test_phase5`, all auto-dropped on teardown).
- **Phase 2B Auth & RBAC:** `14/14` passed
- **Phase 2C Loan Applications & Dashboard:** `15/15` passed
- **Phase 4 Risk Assessments & SHAP ML Client:** `7/7` passed
- **Phase 5 RAG Foundation (`tests/rag.test.js`):** `7/7` passed
  - PDF validation: MIME, `.pdf` extension, `%PDF-` magic header, empty buffer, path traversal filename sanitization.
  - PDF extraction (`pdfjs-dist`): multi-page text + page numbers, repeated header/footer stripping, section heading detection, malformed PDF rejection (`MALFORMED_PDF`), blank/scanned PDF rejection (`isScannedPdf: true`, OCR unsupported message).
  - Chunking: paragraph/sentence/overlap boundaries, `pageStart`/`pageEnd`, empty-text safety, deterministic `chunkId`.
  - Embeddings: empty/wrong-dimension/non-finite vector rejection, bounded retry on transient `429`, NO retry on permanent `401`, timeout handling.
  - Full GridFS + `DocumentChunk` lifecycle *(using injected test embedding client strictly inside the unit test)*: upload → extract → chunk → persist → SHA-256 duplicate skip → private PDF download (`X-Content-Type-Options: nosniff`) → analyst ownership isolation (`404` on cross-user GET/download/search with guessed ID) → admin access → full delete cleanup (`chunks` + `GridFS` + `KnowledgeDocument`).
  - Atlas Vector Search readiness & missing index: `checkVectorIndexReadiness()` accurately reports `queryable: false`, and `searchSimilarChunks()` throws explicit **`503`** (zero local fallback!).
  - Missing `GEMINI_API_KEY` boundary test: real upload returns **`422`**, marks document `failed` with explicit `GEMINI_API_KEY` message, `0` chunks saved (no fake embeddings!).

### Python ML & SHAP Regression (`pytest -v` in `ml-service/`)
- **Result:** **`11 passed, 0 failed`** (`6.24s`, 2 minor upstream warnings). Phase 3 `xgboost v1.0.0` and Phase 4 TreeSHAP remain untouched.

### Frontend Production Build (`npm --prefix frontend run build`)
- **Result:** **Passed** (`✓ built in 6.29s`, 2,104 modules transformed; non-blocking >500 kB chunk advisory remains).

---

## 2. Bugs Caught & Fixed During Testing

1. **Numbered heading regex in `pdfExtractor.js`:** Headings formatted as `2. COLLATERAL GUIDELINES` were missed because the pattern lacked an optional period after the number (`\.?`). Fixed and verified.
2. **Silent empty array on missing Atlas `$vectorSearch` index:** On live MongoDB Atlas, running `$vectorSearch` against a non-existent index silently returns `[]` instead of throwing an error. Updated `vectorSearchService.js` to run `checkVectorIndexReadiness()` whenever `results.length === 0` and throw an explicit actionable **`503`** error when the index is missing, building, or has a dimension mismatch.

---

## 3. Live End-to-End Verification (Real Gemini `gemini-embedding-001` + MongoDB Atlas `$vectorSearch`)

Executed on **2026-12-20** against `finrisk_ai` with real `GEMINI_API_KEY` (never printed) and real Atlas Vector Search index `finrisk_document_chunks_vector_index`:

- **Preflight:**
  - `GEMINI_API_KEY`: set (`length=53`)
  - `GEMINI_EMBEDDING_MODEL`: `gemini-embedding-001`
  - `GEMINI_EMBEDDING_DIMENSION`: `768`
  - Atlas Vector Search index `finrisk_document_chunks_vector_index` on `finrisk_ai.document_chunks`: **`status: "READY"`, `queryable: true`** on all 3 shard nodes (`embedding` `768` dims `cosine`; filters: `ownerId`, `documentStatus`, `documentRef`).
- **Live Ingestion & Persistence:**
  - Uploaded 3-page non-sensitive policy PDF via `POST /api/v1/knowledge/documents` → **`201 Created`** (`1,495ms`)
  - `documentId`: `KD-2026-000001`, `status`: **`ready`**
  - `pageCount`: **`3`**, `chunkCount`: **`1`** (pages `1–3`), `GridFS`: verified (`2,419` bytes)
  - Actual Gemini embedding: `model = gemini-embedding-001`, `dimension = 768`, `finiteAll = true`
- **Live Atlas `$vectorSearch` Retrieval:**
  - Query (Analyst 1): `"What collateral haircut applies to industrial equipment?"` → **`200 OK`** (`attempt 4` after Atlas async indexing, `709ms`)
  - Retrieved: `KD-2026-000001` (`FinRisk Sample Underwriting Policy`, pages `1–3`, `score: 0.820708`, matched collateral rules)
  - Query (Admin): `"minimum credit score for unsecured business loans"` → **`200 OK`** (`score: 0.857213`, matched `690` rule)
- **Security & Cleanup:**
  - Cross-user unscoped search (Analyst 2): **`404`** (pre-filtered by `ownerId` inside `$vectorSearch`)
  - Cross-user guessed `documentId` search (Analyst 2): **`404`**
  - Cross-user PDF download (Analyst 2): **`404`**
  - Failed embedding check: `status = failed`, `chunkCount = 0` (`Gemini API authentication failed. Verify GEMINI_API_KEY in backend/.env.`)
  - Deletion cleanup: **`200 OK`**, `deletedChunks = 1`, `remainingChunks = 0`, `remainingGridFs = 0`, temporary users/audit logs cleaned up.
- **Note:** Automated browser clicking was not executed in this turn (Chrome remote debugging unavailable in prior check); backend API endpoints exercised directly end-to-end.
