# FinRisk AI — MongoDB Atlas Vector Search Setup

## 1. Collection & Index Requirements

- **Database:** `finrisk_ai` (configured via `MONGODB_DB_NAME`)
- **Collection:** `document_chunks`
- **Index Name:** `finrisk_document_chunks_vector_index` (configured via `MONGODB_VECTOR_INDEX_NAME`)
- **Index Type:** `vectorSearch`
- **Similarity Metric:** `cosine`
- **Dimensions:** `768` (must match `GEMINI_EMBEDDING_DIMENSION` in `backend/.env`)

## 2. Exact Vector Search Index Definition (JSON)

```json
{
  "name": "finrisk_document_chunks_vector_index",
  "type": "vectorSearch",
  "definition": {
    "fields": [
      {
        "type": "vector",
        "path": "embedding",
        "numDimensions": 768,
        "similarity": "cosine"
      },
      {
        "type": "filter",
        "path": "ownerId"
      },
      {
        "type": "filter",
        "path": "documentStatus"
      },
      {
        "type": "filter",
        "path": "documentRef"
      }
    ]
  }
}
```

## 3. How to Create the Index in MongoDB Atlas

1. Ensure the `document_chunks` collection exists in your `finrisk_ai` database (create it manually in Atlas UI or after uploading your first document).
2. Open **MongoDB Atlas → Cluster → Atlas Search → Create Search Index**.
3. Choose **JSON Editor** under **Atlas Vector Search**.
4. Select database **`finrisk_ai`** and collection **`document_chunks`**.
5. Name the index **`finrisk_document_chunks_vector_index`**.
6. Paste the **`definition`** object above:
   ```json
   {
     "fields": [
       { "type": "vector", "path": "embedding", "numDimensions": 768, "similarity": "cosine" },
       { "type": "filter", "path": "ownerId" },
       { "type": "filter", "path": "documentStatus" },
       { "type": "filter", "path": "documentRef" }
     ]
   }
   ```
7. Click **Create Search Index** and wait until status changes to **`READY`**.
8. Refresh `GET /api/v1/knowledge/status` (or the Knowledge Base UI) to confirm `vectorIndex.queryable: true`.

## 4. Safety & Error Behavior

- **No silent local fallback:** FinRisk AI **never** replaces `$vectorSearch` with local JavaScript cosine loops.
- Because MongoDB Atlas returns `[]` silently when `$vectorSearch` targets a missing index, `vectorSearchService.js` explicitly calls `checkVectorIndexReadiness()` when results are empty and throws an actionable **HTTP `503`** error if the index is missing, building, or has a dimension mismatch.
- `ownerId` and `documentStatus: "ready"` are applied **inside `$vectorSearch.filter`** (pre-filtering), preventing unauthorized cross-user chunk leakage.
