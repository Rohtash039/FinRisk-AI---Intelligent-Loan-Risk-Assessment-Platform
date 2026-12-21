# FinRisk AI — Gemini Embedding Configuration

## 1. Official SDK & Model

- **SDK:** `@google/genai` (official Google GenAI Node.js SDK)
- **Embedding Model:** **`gemini-embedding-001`** *(never a generative chat model)*
- **Output Dimensionality:** **`768`** *(configurable via `GEMINI_EMBEDDING_DIMENSION`; Matryoshka values supported by `gemini-embedding-001`: `768`, `1536`, `3072`)*
- **Task Types:**
  - Document chunks: `RETRIEVAL_DOCUMENT` (with optional `title`)
  - Search queries: `RETRIEVAL_QUERY`

## 2. Environment Variables (`backend/.env`)

| Variable | Required | Default | Description |
| :--- | :---: | :--- | :--- |
| `GEMINI_API_KEY` | Yes (for live embed/search) | — | Google AI Studio / Gemini API key. Never commit or log it. |
| `GEMINI_EMBEDDING_MODEL` | No | `gemini-embedding-001` | Embedding model identifier. |
| `GEMINI_EMBEDDING_DIMENSION` | No | `768` | Output vector length (must match Atlas Vector Search index `numDimensions`). |
| `GEMINI_EMBEDDING_TIMEOUT_MS` | No | `15000` | Per-request timeout in ms. |
| `GEMINI_EMBEDDING_MAX_RETRIES` | No | `3` | Bounded retries for transient / `429` errors with exponential backoff. |
| `GEMINI_EMBEDDING_CONCURRENCY` | No | `3` | Maximum parallel embedding requests per document. |

## 3. Validation & Resilience (`embeddingService.js`)

- Rejects empty vectors, length mismatches (`!== GEMINI_EMBEDDING_DIMENSION`), and non-finite numeric entries (`NaN`, `Infinity`).
- Retries **only** transient errors (`429`, `500`, `502`, `503`, `504`, network failures) with exponential backoff (`350ms * 2^attempt`).
- Does **not** retry permanent failures (`400`, `401`, `403`, invalid API key, bad dimension).
- Never logs `GEMINI_API_KEY` or full document text.
- Stores `embeddingModel` and `embeddingDimension` on every chunk and filters `$vectorSearch` results by active `embeddingModel` so vectors from incompatible models are never mixed.

## 4. Current Workspace Status

As of Phase 5 completion, `GEMINI_API_KEY` is **not yet configured** in `backend/.env`. All live embedding calls fail cleanly with HTTP `503` until you add a valid key.
