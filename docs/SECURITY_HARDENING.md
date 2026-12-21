# FinRisk AI — Security Hardening Review (Phase 7)

## Implemented Controls

| Layer | Control |
| :--- | :--- |
| **HTTP Headers** | `helmet` enabled in Express (`x-powered-by` disabled, `Cross-Origin-Resource-Policy: same-site`, `Referrer-Policy: strict-origin-when-cross-origin`). Nginx adds `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy` on static routes and uses `proxy_hide_header` inside `/api/` to prevent duplicate headers. |
| **Authentication** | `bcrypt` (12 salt rounds), HTTP-only JWT cookie (`finrisk_auth`, `SameSite=Lax`, `Secure` in production). Zero `localStorage`/`sessionStorage` tokens. |
| **RBAC & Isolation** | Ownership checks enforced inside MongoDB queries for `LoanApplication`, `RiskAssessment`, `KnowledgeDocument`, `DocumentChunk` (`$vectorSearch` pre-filter), `Conversation`, and `Report`. Cross-user lookups return `404`. |
| **Service-to-Service Auth** | Constant-time `crypto.timingSafeEqual` / `hmac.compare_digest` check of `X-Internal-Service-Token` (`INTERNAL_SERVICE_SECRET`) on both Express internal routes and Python `/chat`. |
| **Rate Limiting** | Dedicated `express-rate-limit` limiters on login, register, application writes, knowledge upload/search, assistant chat, and report/CSV exports. |
| **Input & Upload Safety** | `1mb` JSON limit, strict PDF validation (`.pdf`, MIME, `%PDF-`, size, page cap, path-traversal stripping), encrypted/malformed/scanned PDF rejection, explicit mass-assignment allowlists. |
| **CSV & Report Safety** | RFC 4180 escaping + spreadsheet formula injection neutralization (`=`, `+`, `-`, `@`, `\t`, `\r` prefixed with `'`). Private GridFS buckets with `Cache-Control: no-store` and `nosniff`. |
| **AI & RAG Safety** | Prompt-injection blocking on user queries, `<untrusted_document_evidence>` wrapping for retrieved PDF text, secret-pattern scrubbing on outputs, strict 2-path tool allowlist, `MAX_TOOL_CALLS = 3` and `recursion_limit`. |
| **Container Hardening** | Multi-stage Dockerfiles, non-root users (`node`, `appuser`, `nginx-unprivileged`), internal bridge network (`finrisk_internal`), zero embedded secrets, `.dockerignore` excluding `.env`/tests/raw datasets. |
| **Secret & PII Redaction** | Structured JSON logger strips sensitive keys (`password`, `secret`, `token`, `apiKey`, `cookie`, `email`, `phone`) and scrubs `AIza...`, `Bearer ...`, and `mongodb+srv://...` strings. Request query strings are stripped from access logs. |

## Remaining Known Security Notes

- **Dependency audit (`npm audit`):**
  - **Frontend:** Upgraded `react-router-dom` (`6.28.1` → `7.18.8`) and `vitest` (`3.2.7` → `5.1.2`) cleanly with peer compatibility (`vite 6.4.6`, `react 18`); **`npm audit` now reports `0 vulnerabilities`**.
  - **Backend:** `mongoose@8.24.15` previously pulled `mongodb@6.20.0` (3 advisories). Added safe same-major `"overrides": { "mongodb": "6.22.0" }` (`bson ^6.10.4` unchanged), which **eliminates reachable HIGH `GHSA-77w5-j825-v4qm`** (CWE-226 timeout reply exposure); all **61/61** integration tests pass. Remaining 2 advisories inside `mongodb@6.22.0` (`GHSA-qmhq-mh7j-xr7c` critical SRV validation — requires attacker-controlled `MONGODB_URI`/DNS spoofing; `GHSA-c5cf-gf4q-92vj` moderate OIDC — **not reachable**, app uses Atlas SCRAM+TLS) are fixed only in `mongodb@7.9+` (`mongoose@9.13.6`, breaking major version deferred).
- **CSRF defense-in-depth:** `SameSite=Lax` protects cookie auth against standard cross-site POSTs; adding explicit double-submit CSRF tokens or custom-header checks is recommended for public multi-origin production deployments.
- **No automated antivirus scanning on PDF uploads:** Add ClamAV or cloud object scanning before accepting untrusted external borrower uploads.
