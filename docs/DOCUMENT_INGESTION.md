# FinRisk AI — PDF Document Ingestion Pipeline

## 1. Supported Categories

- `loan_policy`
- `institution_guideline`
- `rbi_circular`
- `credit_risk_policy`
- `financial_report`
- `other`

## 2. Security Validation (`pdfValidation.js`)

Every upload undergoes strict verification before storage or extraction:
1. File present and non-empty (`400`).
2. Size within `RAG_MAX_PDF_MB` (default `15 MB`, `413`).
3. Extension strictly `.pdf` (`400`).
4. MIME type strictly `application/pdf` (`400`).
5. Binary magic header starts with `%PDF-` (`400`).
6. Filename sanitized against path traversal (`../`, `\`, control chars) and stored **strictly as metadata** — GridFS uses internal `${documentId}.pdf` names.
7. SHA-256 hash computed for per-owner duplicate detection.

## 3. Lifecycle States (`KnowledgeDocument.status`)

`uploaded` → `processing` → `ready` | `failed` → `deleting` (removed)

- Duplicate uploads matching `(ownerId, sha256Hash, status: 'ready', embeddingModel, embeddingDimension, chunkConfig)` return HTTP `200` with `duplicate: true` without generating duplicate embeddings.
- Partial chunks are deleted whenever processing fails, preventing half-indexed documents from appearing in retrieval.
- Deletion transitions the document and its chunks to `deleting` first so retrieval filters exclude them immediately, then removes chunks, GridFS binary, and document record.

## 4. Text Extraction (`pdfExtractor.js`)

Uses Mozilla's maintained **`pdfjs-dist`** (`legacy/build/pdf.mjs`):
- Extracts text page by page with line reconstruction using Y coordinates.
- Detects and strips repeated identical headers/footers appearing on `>= 60%` of pages (when `pageCount >= 3`).
- Detects probable section headings (`1. UNDERWRITING POLICY`, `CHAPTER 2`, `ALL CAPS HEADINGS`).
- Explicitly rejects:
  - Encrypted / password-protected PDFs (`422`, `ENCRYPTED_PDF`)
  - Malformed / corrupted PDFs (`400`, `MALFORMED_PDF`)
  - Oversized page count (`> RAG_MAX_PDF_PAGES`, default `150`)
  - **Scanned / image-only PDFs** (`422`, `isScannedPdf: true`, explicit message that OCR is not supported in Phase 5)

## 5. Page-Aware Chunking (`chunkingService.js`)

- Default `RAG_CHUNK_SIZE = 1000` characters, `RAG_CHUNK_OVERLAP = 150` characters.
- Splits on paragraph boundaries first, then sentence/clause boundaries, then word boundaries only for exceptionally long clauses.
- Preserves `chunkId` (`KD-YYYY-XXXXXX-C0001`), `documentId`, `ownerId`, `pageStart`, `pageEnd`, `chunkIndex`, `sectionTitle`, `sourceFilename`, `documentTitle`, and `category`.
- Never combines text from unrelated documents.
