# FinRisk AI — Final Manual-Demo Guide, 5-Minute Script, Resume Bullets & Interview Q&A

**Application URL (Docker Compose):** `http://localhost:8080`  
**Readiness Endpoint:** `http://localhost:8080/api/v1/health/ready`  
**Audit Reference:** [`FINAL_RELEASE_AUDIT.md`](../FINAL_RELEASE_AUDIT.md)

> **Important Honesty Note:** Automated unit/integration tests (`96/96`), production build, Docker Compose health checks (`4/4` healthy), live containerized HTTP E2E checks (`12/12`), and byte-level PDF checks passed. Interactive browser clicking remains **BLOCKED** for automated agents because Chrome DevTools remote debugging is unavailable on this host (`DevToolsActivePort` not present). Run the pre-demo manual browser checklist below before your live presentation.

---

## 1. Pre-Demo Manual Browser Checklist (`http://localhost:8080`)

Start the stack first:
```powershell
cd A:\ML\FintechAI
docker compose --env-file backend\.env up -d
docker compose --env-file backend\.env ps
```

Walk through these **8 checks** in a browser before presenting:
1. **Authentication (`/register`, `/login`):** Register a fresh analyst account, sign out, try a wrong password (confirm error state), sign in properly, refresh the page (confirm session persists via HTTP-only `finrisk_auth` cookie).
2. **Dashboard (`/`):** Verify metrics reflect real MongoDB counts (zero mock figures) and clean empty states before adding records.
3. **Loan Applications (`/applications`):** Create a realistic loan application, advance status from `draft` → `pending_review`, test search/filter/pagination, edit a field, and verify updates persist.
4. **Risk Assessments (`/assessments`):** Run an XGBoost `v1.0.0` prediction on the application; confirm calibrated probability, `22.52%` decision threshold, TreeSHAP chart directionality (risk-increasing vs. risk-reducing), and immutable history across refresh.
5. **Knowledge Base (`/knowledge-base`):** Upload a non-sensitive text-based policy PDF; wait ~10–15 seconds for `ready` + Atlas `$vectorSearch` sync; run a semantic query; download original PDF; verify `.txt` or blank PDFs are rejected honestly.
6. **AI Financial Assistant (`/assistant`):** Ask a question answered by the uploaded PDF (expand **Verified Sources** and check page numbers), ask an unanswerable question (confirm honest refusal), ask about the assessed loan ID (verify Risk Context Card distinguishing calibrated probability vs. uncalibrated TreeSHAP log-odds), try a prompt-injection message (confirm blocked), rename & delete a thread.
7. **Reports (`/reports`):** Generate a Credit Risk Assessment PDF and a Financial Credit Memo PDF (with policy citations), download both, confirm `xgboost v1.0.0` (single `v`), export all 3 CSVs, inspect that no email/phone leaks, and delete test reports.
8. **Settings (`/settings`) & Responsiveness:** Confirm all 3 proxied health cards (**Backend API & Atlas**, **ML Service**, **Assistant**) show green `Healthy` badges inside Docker, open mobile width (`~390px`) to verify sidebar toggle, zero horizontal overflow, and zero browser console errors.

---

## 2. Professional 5-Minute BTech Project Demonstration Script

### 0:00 – 0:35 | Problem Statement & Objectives
- **Show:** Login screen → Dashboard (`/`).
- **Say:** "Financial institutions evaluate loan risk across three disconnected silos: borrower application data, opaque machine-learning default scores, and dense regulatory/internal lending policies. **FinRisk AI** unifies these into one auditable analyst workspace with four goals: real database-backed loan workflows, calibrated credit-risk scoring with local explainability, citation-grounded policy RAG using vector search, and compliance-ready PDF/CSV reporting — all containerized with strict security controls."

### 0:35 – 1:10 | System Architecture & Tech Stack
- **Show:** Settings & Service Health (`/settings`) — all 3 green `Healthy` cards proxied through nginx → Express.
- **Say:** "This is a four-service Docker Compose architecture running strictly JavaScript on the web tier and Python on the AI/ML tier:
  - **Frontend:** React 18, Vite 6, Tailwind CSS, React Router 7, Recharts served via unprivileged nginx (`:8080`).
  - **Backend Gateway:** Node 22 + Express + Mongoose 8 connected to **MongoDB Atlas** (`:5000`, internal only).
  - **ML Service:** FastAPI serving **XGBoost v1.0.0** + **TreeSHAP** (`:8000`, internal only).
  - **Assistant Service:** FastAPI running an 8-node **LangGraph** `StateGraph` with **Gemini 2.5 Flash** (`:8001`, internal only).
  Only the frontend port is exposed externally; services authenticate internally using constant-time `X-Internal-Service-Token` verification and propagate `X-Request-ID` correlation IDs."

### 1:10 – 1:45 | Loan Application Workflow & Auth
- **Show:** Applications (`/applications`) → create or open an application (`FR-2026-XXXXXX`) → `pending_review`.
- **Say:** "Authentication uses `bcrypt` (12 rounds) and HTTP-only `SameSite=Lax` JWT cookies — zero tokens in `localStorage`. Every loan application gets a concurrency-safe atomic ID via a MongoDB counter, strict ownership scoping (analysts see only their own; admins see all), controlled status transitions, soft deletion, and immutable non-PII `AuditLog` entries. Crucially, applicant PII (name, email, phone) is stored separately from the 9-feature ML payload."

### 1:45 – 2:30 | XGBoost Credit-Risk Prediction & Calibration
- **Show:** Click **Run Risk Assessment** → Assessment Detail page.
- **Say:** "Predictions run live through FastAPI using **`xgboost v1.0.0`**, trained on **1,345,310 resolved LendingClub loans** (`2007–2018Q4`, excluding ongoing/ambiguous loans and all post-origination leakage columns) with a strict **chronological 70/15/15 split**. Comparing Logistic Regression, Random Forest, and XGBoost on validation data selected XGBoost (`ROC-AUC 0.6662` val, **`0.6738` test**, `PR-AUC 0.3349`, `Recall 0.7247`). We then applied validation **Isotonic Regression calibration**, lowering Brier score from `0.2199` to `0.1746` on validation (`0.1580` on test), with decision threshold **`0.2252`**."

### 2:30 – 3:05 | TreeSHAP Explainability
- **Show:** Local SHAP chart + Global base log-odds (`0.001883`).
- **Say:** "Every score is persisted immutably with **TreeSHAP** (`shap 0.54.1`) local attributions showing exact risk-increasing (red) and risk-reducing (green) drivers. We explicitly disclose an important ML subtlety: **TreeSHAP explains the uncalibrated XGBoost log-odds margin** (additivity error ~`3e-8`), whereas the displayed default probability applies Isotonic calibration — so analysts never confuse log-odds with probability deltas."

### 3:05 – 3:45 | Financial Document RAG (Gemini Embeddings + Atlas Vector Search)
- **Show:** Knowledge Base (`/knowledge-base`) → uploaded policy PDF (`ready`, `768` dims) → semantic search result.
- **Say:** "When an analyst uploads a financial PDF, the backend validates MIME/extension/magic bytes (`%PDF-`), rejects malformed/encrypted/scanned PDFs honestly, stores originals privately in **MongoDB GridFS**, extracts text page-by-page with `pdfjs-dist`, chunks with overlap, generates **`768`-dimensional vectors via `gemini-embedding-001`**, and executes real **MongoDB Atlas `$vectorSearch`** with ownership and status pre-filters inside the index — zero local cosine fallback."

### 3:45 – 4:25 | LangGraph AI Financial Assistant
- **Show:** AI Financial Assistant (`/assistant`) → policy question (expand Verified Sources) → assessment explanation → prompt injection block.
- **Say:** "Chat turns pass through an explicit 8-node **LangGraph `StateGraph`**: input validation with prompt-injection blocking, structured Gemini 2.5 Flash intent classification, allowlisted read-only callbacks for Atlas `$vectorSearch` and persisted risk assessments, bounded context assembly inside `<untrusted_document_evidence>` XML tags, grounded synthesis, deterministic `chunkId` citation verification (stripping hallucinated IDs), and secret scrubbing. If evidence is missing, it refuses honestly instead of hallucinating policy rules."

### 4:25 – 5:00 | Compliance Reports, Security & Testing
- **Show:** Reports (`/reports`) → Assessment PDF, Credit Memo PDF, CSV export → close with test summary.
- **Say:** "Finally, analysts generate audit-ready **PDF reports** via `pdf-lib` stored privately in GridFS — clearly separating ML output, retrieved policy citations, and analyst notes — plus **formula-injection-neutralized, PII-minimized CSV exports**. Across the full monorepo we have **96 automated tests passing** (`61` backend Atlas integration, `11` frontend Vitest, `11` ML pytest, `13` assistant pytest), **12/12 live Docker E2E checks**, **0 frontend npm vulnerabilities**, and a GitHub Actions CI pipeline. Thank you — happy to take questions."

---

## 3. Five Resume Bullet Points (Verified Metrics Only)

1. **Architected FinRisk AI**, a 4-service Dockerized lending risk platform (React 18/Vite, Node 22/Express, MongoDB Atlas, Python/FastAPI) featuring HTTP-only JWT RBAC, concurrency-safe loan workflows, immutable audit logs, structured JSON logging with `X-Request-ID` tracing, and GitHub Actions CI.
2. **Built a reproducible credit-risk ML pipeline** on **1.345M resolved LendingClub loans** using chronological 70/15/15 splitting, leakage guards, and validation-set Isotonic calibration; deployed **`xgboost v1.0.0`** (`0.6738` test ROC-AUC, `0.3349` PR-AUC, `0.1580` Brier) with **TreeSHAP** local/global explainability (`~3e-8` additivity error).
3. **Engineered a real RAG document pipeline** using `pdfjs-dist` page-aware extraction, private **MongoDB GridFS**, **`gemini-embedding-001` (`768` dims)**, and **Atlas `$vectorSearch`** with ownership pre-filtering, duplicate SHA-256 detection, and zero local-fallback policy.
4. **Developed an 8-node LangGraph AI Financial Assistant** powered by **Gemini 2.5 Flash** with structured intent routing, strict read-only tool allowlisting, prompt-injection blocking, secret scrubbing, and deterministic citation validation eliminating hallucinated document references.
5. **Hardened compliance reporting & security**, delivering `pdf-lib` risk/credit-memo PDFs, formula-injection-safe PII-minimized CSV exports, `0` frontend `npm audit` vulnerabilities, safe `mongodb@6.22.0` remediation of `GHSA-77w5-j825-v4qm`, and **96/96 passing automated tests** plus **12/12 live containerized E2E checks**.

---

## 4. Twenty-Five Technical Interview Questions & Answers

### System Architecture & Backend
1. **Why split Express, ML Service, and Assistant Service instead of one monolith?**  
   Node.js/Express excels at I/O-heavy auth, REST APIs, GridFS streaming, and MongoDB ownership enforcement, while Python owns XGBoost, SHAP, and LangGraph natively. Keeping `assistant-service` stateless (calling back into Express over an allowlisted internal API) avoids duplicating MongoDB/GridFS/embedding logic.
2. **How is service-to-service communication authenticated?**  
   Using a shared secret (`INTERNAL_SERVICE_SECRET`) in `X-Internal-Service-Token`, verified with constant-time comparison (`crypto.timingSafeEqual` in Node, `hmac.compare_digest` in Python) to prevent timing side-channel attacks.
3. **Why use HTTP-only cookies instead of `localStorage` for JWTs?**  
   `localStorage` is readable by any XSS script. HTTP-only, `SameSite=Lax` (and `Secure` in production) cookies keep tokens invisible to JavaScript.
4. **How do you prevent race conditions when generating `FR-YYYY-XXXXXX` IDs?**  
   An atomic MongoDB `Counter.findOneAndUpdate(..., { $inc: { seq: 1 } }, { upsert: true, new: true })` guarantees strictly unique sequential IDs under concurrent requests.
5. **Why soft-delete loan applications, conversations, and reports?**  
   Financial systems require auditability and referential integrity; setting `isDeleted: true` and `deletedAt` excludes records from active queries while preserving historical audit trails (while GridFS blobs for deleted reports/PDFs are purged to reclaim storage).
6. **How do you prevent cross-user IDOR attacks?**  
   Every MongoDB query, GridFS download, and Atlas `$vectorSearch` pre-filter scopes directly by authenticated `req.user._id` (unless `role === 'admin'`). Returning `404` instead of `403` prevents enumerating another analyst's record IDs.
7. **How does `SettingsPage` check internal Docker services without exposing ports `8000`/`8001`?**  
   Express exposes `GET /api/v1/health/ready`, which probes MongoDB, `ml-service:8000/ready`, and `assistant-service:8001/health` inside the private `finrisk_internal` Docker bridge network.

### Machine Learning, Calibration & Explainability
8. **Why did you use a chronological 70/15/15 split instead of a random split?**  
   Credit macro-regimes shift over time. Random splitting leaks future economic conditions into training and inflates test metrics; chronological splitting by origination date (`issue_d`) mirrors real-world deployment.
9. **What is target leakage and how did you prevent it?**  
   Post-origination fields (recoveries, final payment dates/amounts, ongoing loan statuses) are unavailable at application time. We excluded all ongoing loans (keeping only `Fully Paid` / `Charged Off`) and enforced a strict 9-feature origination-time schema.
10. **How did you handle class imbalance?**  
    Training-only weighting (`scale_pos_weight` for XGBoost, class weights for LR/RF) — never oversampling before splitting, which would leak synthetic duplicates into validation/test.
11. **Why calibrate XGBoost probabilities with Isotonic Regression?**  
    Weighted boosting optimizes ranking (ROC-AUC) but distorts raw probability calibration. Validation-fit Isotonic Regression reduced Brier score from `0.2199` to `0.1746` (`0.1580` on test), making probabilities reflect true default rates.
12. **Why choose decision threshold `0.2252` instead of `0.50`?**  
    In lending, false negatives (missed defaults) are far costlier than false positives (extra manual review). Tuning on validation balanced precision and recall (`0.7247` test recall).
13. **What is the difference between calibrated probability and TreeSHAP values?**  
    `TreeExplainer` decomposes the **uncalibrated** XGBoost log-odds margin (`baseValue + Σ shapValue = uncalibratedMargin`). Isotonic Regression is a non-parametric monotonic step function applied afterward, so SHAP values must never be read as percentage-point deltas on the calibrated probability.
14. **Why did you keep applicant PII out of the ML payload?**  
    To prevent proxy discrimination, preserve regulatory fairness, and minimize PII exposure across microservices; only 9 financial/credit features reach `ml-service`.
15. **How does the app behave if `ml-service` is down or missing model artifacts?**  
    Fail-closed explicit errors: `/ready` and `/predict` return `503` when artifacts are absent, Express maps outages to `503`, timeouts to `504`, and malformed payloads to `502` — never fake predictions.

### RAG, Embeddings, Atlas Vector Search & LangGraph
16. **Why use `gemini-embedding-001` (`768` dims) with `RETRIEVAL_DOCUMENT` vs `RETRIEVAL_QUERY`?**  
    Asymmetric task types optimize vector geometry so short user questions align closely with longer policy passages while `768` dims balance recall, Atlas storage, and query latency.
17. **Why store PDFs in MongoDB GridFS instead of regular document fields or local disk?**  
    MongoDB documents cap at 16 MB, and local container disks are ephemeral. GridFS streams large binaries safely in private buckets without exposing public URLs.
18. **How do you detect scanned/image-only PDFs?**  
    `pdfjs-dist` extracts text per page; if total extractable characters fall below the threshold, the document is marked `failed` with an honest message noting OCR is not supported in this phase.
19. **Why refuse to fall back to local cosine similarity when the Atlas Vector Search index is missing?**  
    Silent local fallback hides misconfigured production indexes, breaks scalability, and masks security pre-filtering bugs. Instead, `vectorSearchService.js` inspects `listSearchIndexes()` when results are empty and throws an explicit `503`.
20. **Walk through your 8-node LangGraph workflow.**  
    `input_validation` (length + prompt-injection guard) → `intent_classification` (structured Gemini output) → conditional `retrieve_documents` and/or `fetch_risk_assessment` → bounded `assemble_context` → `generate_answer` (fail-closed if evidence missing) → `validate_answer` (citation ID verification + secret scrubbing) → `finalize_response`.
21. **How do you prevent prompt injection from uploaded PDFs?**  
    Retrieved chunks are wrapped in `<untrusted_document_evidence>` XML tags, flagged by `detect_prompt_injection()`, treated strictly as passive data by the system prompt, bounded by `MAX_TOOL_CALLS = 3` and a 2-path tool allowlist, and output-checked by `scrub_secret_patterns()`.
22. **How do you stop hallucinated citations?**  
    Gemini outputs `citedChunkIds`; `validate_answer` deterministically checks every ID against the exact set of chunks retrieved in that turn, stripping any unknown ID (`stripped_N_invalid_citations`).

### Security, Testing & DevOps
23. **How do you neutralize CSV formula injection?**  
    `csvSanitizer.js` prefixes any string cell beginning with `=`, `+`, `-`, `@`, `\t`, or `\r` (ignoring leading whitespace) with a single quote (`'`) before applying RFC 4180 quoting.
24. **Why did you override `mongodb@6.22.0` instead of running `npm audit fix --force`?**  
    `--force` jumps `mongoose` from `8.x` to `9.x` (breaking major version). Checking `mongodb` 6.x releases revealed `6.22.0` uses the exact same `bson ^6.10.4` and eliminates the reachable HIGH timeout reply-exposure advisory (`GHSA-77w5-j825-v4qm`) with all `61/61` backend tests passing.
25. **Why isolate backend integration tests into separate Atlas databases and mock only frontend unit tests?**  
    Backend tests verify real Mongoose schemas, indexes, aggregations, and GridFS in auto-dropped `finrisk_ai_test_*` DBs without touching dev data; frontend Vitest tests mock network boundaries for fast deterministic UI validation while live E2E verifies full stack wiring.

---

## 5. Known Production Security Limitations

Be transparent during Q&A — evaluators value honest engineering judgment:
1. **Two remaining transitive `mongodb@6.22.0` advisories** (`GHSA-qmhq-mh7j-xr7c` critical SRV validation — requires attacker-controlled `MONGODB_URI`/DNS spoofing; `GHSA-c5cf-gf4q-92vj` moderate OIDC — **not reachable**, app uses Atlas SCRAM+TLS). Full resolution requires a planned **Mongoose 9** (`mongodb@7.9+`) migration.
2. **Double-submit CSRF tokens** are not yet added (current protection relies on `SameSite=Lax` cookies).
3. **PDF malware/antivirus scanning** (e.g., ClamAV) is not provisioned for untrusted external uploads.
4. **TLS/HTTPS termination** and a cloud **secret manager** must sit in front of the stack for public deployment (`NODE_ENV=production` emits `Secure` cookies).
5. **No OCR** for scanned/image-only PDFs and **no SSE token streaming** in the AI Assistant (returns validated JSON after citation checks).
