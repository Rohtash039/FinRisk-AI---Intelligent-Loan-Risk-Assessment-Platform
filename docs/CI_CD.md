# FinRisk AI — CI/CD Pipeline (GitHub Actions)

Workflow file: [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)

Triggers on pushes and pull requests to `main` and `master`.

## Jobs

1. **`frontend`:** `npm ci`, `npm test` (Vitest + React Testing Library), `npm run build` (Vite production bundle) with npm caching.
2. **`backend`:** `npm ci`, `node --check` module syntax verification, unit-safe CSV formula injection check. When `MONGODB_TEST_URI`, `JWT_TEST_SECRET`, and `INTERNAL_SERVICE_TEST_SECRET` repository secrets are configured, also executes the full isolated-DB `npm test` integration suite.
3. **`ml-service`:** Python 3.12 + pip cache, `pytest -v` (11 tests, no retraining).
4. **`assistant-service`:** Python 3.12 + pip cache, `pytest -v` (13 tests, controlled doubles).
5. **`docker-build`:** Runs after all four jobs pass. Validates `docker compose config --quiet` (using placeholder env values) and executes `docker build` for all four service Dockerfiles (`frontend`, `backend`, `ml-service`, `assistant-service`).

## Security Notes

- Minimal workflow permissions (`contents: read`).
- No secrets printed or committed; external Atlas/Gemini credentials are read exclusively from GitHub Actions Secrets when explicitly configured.
- Mandatory unit, syntax, pytest, build, and Docker checks fail the pipeline immediately on error.
