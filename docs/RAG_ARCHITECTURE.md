# FinRisk AI — RAG Architecture (Phase 5 Foundation)

Phase 5 builds the production-oriented **Retrieval-Augmented Generation (RAG) foundation** inside the existing Node.js + Express backend. **Gemini answer generation, conversational chat, and LangGraph agent orchestration are intentionally deferred to Phase 6.**

```mermaid
flowchart TD
    subgraph Ingest ["1. Ingestion Pipeline (Node.js Backend)"]
        Upload["Authenticated PDF Upload (Multer memoryStorage)"] --> Validate["pdfValidation.js: .pdf, MIME, %PDF- magic bytes, size, SHA-256"]
        Validate --> Dedup{"Duplicate hash + model + chunk config?"}
        Dedup -->|"Yes (ready)"| ReturnExisting["Return Existing Doc (no re-embedding)"]
        Dedup -->|"No"| GridFS[("Private MongoDB GridFS (knowledge_pdfs)")]
        GridFS --> Extract["pdfExtractor.js (pdfjs-dist): page-by-page, headers/footers, scanned detection"]
        Extract --> Chunk["chunkingService.js: paragraph/sentence, pageStart/pageEnd, overlap"]
        Chunk --> Embed["embeddingService.js (@google/genai gemini-embedding-001, RETRIEVAL_DOCUMENT)"]
        Embed --> Chunks[("MongoDB Atlas: document_chunks")]
    end

    subgraph Retrieve ["2. Semantic Retrieval (Phase 5)"]
        Query["POST /api/v1/knowledge/search"] --> Auth["JWT Auth + Ownership / Document Check"]
        Auth --> QEmbed["embeddingService.embedQuery (RETRIEVAL_QUERY)"]
        QEmbed --> VecSearch["MongoDB Atlas $vectorSearch (cosine, pre-filter ownerId + documentStatus)"]
        VecSearch --> CheckIdx{"Results empty?"}
        CheckIdx -->|"Verify index"| Readiness["checkVectorIndexReadiness() -> 503 if index missing"]
        VecSearch -->|"Matched"| Citations["Ranked Chunks + Document ID + Page Range + Score"]
    end
```

## Key Architectural Decisions

- **No extra microservice:** Runs cleanly inside the existing Express backend (`backend/src/services/rag/`).
- **Private PDF storage:** Original PDFs are stored in MongoDB **GridFS** (`knowledge_pdfs` bucket), never as ordinary document fields and never exposed as public static files. Downloads stream through `GET /api/v1/knowledge/documents/:id/download` with ownership checks and `X-Content-Type-Options: nosniff`.
- **Zero silent fallbacks:** If `GEMINI_API_KEY` is missing, or if the MongoDB Atlas Vector Search index is missing/unready, the API fails explicitly with HTTP `503` and actionable setup instructions. It never fabricates embeddings or runs local cosine fallbacks.
- **No PII or ML model coupling:** XGBoost `v1.0.0` and Phase 4 SHAP endpoints remain completely untouched.
