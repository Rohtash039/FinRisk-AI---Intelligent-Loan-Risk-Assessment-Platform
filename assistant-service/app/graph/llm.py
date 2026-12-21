"""Official Google GenAI wrapper for Gemini 2.5 Flash structured and grounded generation."""

from __future__ import annotations

import json
import logging
import time
from typing import TypeVar

from google import genai
from google.genai import types
from pydantic import BaseModel

from app.core.config import Settings

T = TypeVar("T", bound=BaseModel)

logger = logging.getLogger(__name__)

MAX_TRANSIENT_RETRIES = 2
RETRY_DELAYS_SECONDS = (0.7, 1.6)


class GeminiLLMError(Exception):
    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


def _is_transient_gemini_error(msg: str) -> bool:
    lower = msg.lower()
    return any(
        token in lower
        for token in (
            "503",
            "502",
            "504",
            "500",
            "unavailable",
            "high demand",
            "deadline",
            "timeout",
            "temporarily",
            "connection reset",
            "server error",
        )
    )


class GeminiClient:
    """Thin wrapper around the official google-genai SDK using Gemini 2.5 Flash."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.model = settings.gemini_generation_model
        self._client: genai.Client | None = None

    def _get_client(self) -> genai.Client:
        if not self.settings.gemini_configured:
            raise GeminiLLMError(
                "GEMINI_API_KEY is not configured in assistant-service/.env.",
                status_code=503,
            )
        if self._client is None:
            self._client = genai.Client(api_key=self.settings.gemini_api_key)
        return self._client

    def generate_structured(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        response_schema: type[T],
        temperature: float = 0.0,
    ) -> T:
        client = self._get_client()
        response = None
        last_exc: Exception | None = None

        for attempt in range(MAX_TRANSIENT_RETRIES + 1):
            try:
                response = client.models.generate_content(
                    model=self.model,
                    contents=user_prompt,
                    config=types.GenerateContentConfig(
                        system_instruction=system_prompt,
                        temperature=temperature,
                        response_mime_type="application/json",
                        response_schema=response_schema,
                    ),
                )
                break
            except Exception as exc:
                last_exc = exc
                msg = str(exc)
                lower = msg.lower()

                if "api key" in lower or "401" in lower or "403" in lower:
                    raise GeminiLLMError(
                        "Gemini authentication failed. Verify GEMINI_API_KEY.",
                        status_code=502,
                    ) from exc

                if "429" in lower or "quota" in lower or "resource_exhausted" in lower:
                    if attempt < MAX_TRANSIENT_RETRIES:
                        time.sleep(RETRY_DELAYS_SECONDS[attempt])
                        continue
                    raise GeminiLLMError(
                        "Gemini generation rate limit or quota exceeded.",
                        status_code=429,
                    ) from exc

                if attempt < MAX_TRANSIENT_RETRIES and _is_transient_gemini_error(msg):
                    logger.warning(
                        "Transient Gemini error (%s) on attempt %d/%d; retrying.",
                        type(exc).__name__,
                        attempt + 1,
                        MAX_TRANSIENT_RETRIES + 1,
                    )
                    time.sleep(RETRY_DELAYS_SECONDS[attempt])
                    continue

                logger.error(
                    "Gemini generate_content failed (%s): status=%s",
                    type(exc).__name__,
                    getattr(exc, "code", "unknown"),
                )
                raise GeminiLLMError(
                    "Gemini generation service failed to respond.",
                    status_code=503,
                ) from exc

        if response is None:
            raise GeminiLLMError(
                "Gemini generation service failed to respond.",
                status_code=503,
            ) from last_exc

        raw_text = (response.text or "").strip()
        if not raw_text:
            raise GeminiLLMError("Gemini returned an empty response.", status_code=502)

        try:
            parsed = json.loads(raw_text)
            return response_schema.model_validate(parsed)
        except Exception as exc:
            raise GeminiLLMError(
                "Gemini returned malformed structured output.",
                status_code=502,
            ) from exc
