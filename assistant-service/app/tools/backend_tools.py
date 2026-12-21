"""Strict allowlist of internal read-only Express backend tools.

Never executes arbitrary queries, shell commands, or creates new ML assessments.
Every call sends the shared `X-Internal-Service-Token` plus verified `userId`/`userRole`.
"""

from __future__ import annotations

from typing import Any
import httpx


class BackendToolError(Exception):
    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


class ExpressToolClient:
    """Allowlisted client for Express internal assistant tool endpoints."""

    ALLOWED_PATHS = frozenset(
        {
            "/internal/assistant/retrieve",
            "/internal/assistant/assessment-context",
        }
    )

    def __init__(
        self,
        backend_api_url: str,
        internal_secret: str,
        timeout_ms: int = 15000,
    ) -> None:
        self.base_url = backend_api_url.rstrip("/")
        self.internal_secret = internal_secret
        self.timeout_seconds = max(timeout_ms / 1000.0, 1.0)

    def _post(self, path: str, payload: dict[str, Any]) -> dict[str, Any]:
        if path not in self.ALLOWED_PATHS:
            raise BackendToolError(f"Tool path not permitted: {path}", status_code=403)

        url = f"{self.base_url}{path}"
        headers = {
            "Content-Type": "application/json",
            "X-Internal-Service-Token": self.internal_secret,
        }

        try:
            with httpx.Client(timeout=self.timeout_seconds) as client:
                response = client.post(url, json=payload, headers=headers)
        except httpx.TimeoutException as exc:
            raise BackendToolError("Backend tool request timed out.", status_code=504) from exc
        except httpx.RequestError as exc:
            raise BackendToolError("Backend tool service is unavailable.", status_code=503) from exc

        try:
            data = response.json()
        except Exception as exc:
            raise BackendToolError("Backend tool returned non-JSON response.", status_code=502) from exc

        if response.status_code == 404:
            return {
                "not_found": True,
                "message": data.get("error", {}).get("message", "No matching records found."),
            }

        if response.status_code >= 400:
            err_msg = data.get("error", {}).get("message", f"Backend tool failed with HTTP {response.status_code}.")
            raise BackendToolError(err_msg, status_code=response.status_code)

        return data.get("data", data)

    def retrieve_documents(
        self,
        *,
        user_id: str,
        user_role: str,
        query: str,
        top_k: int = 5,
        document_id: str | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "userId": user_id,
            "userRole": user_role,
            "query": query,
            "topK": top_k,
        }
        if document_id:
            payload["documentId"] = document_id
        return self._post("/internal/assistant/retrieve", payload)

    def fetch_assessment_context(
        self,
        *,
        user_id: str,
        user_role: str,
        application_id: str | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "userId": user_id,
            "userRole": user_role,
        }
        if application_id:
            payload["applicationId"] = application_id
        return self._post("/internal/assistant/assessment-context", payload)
