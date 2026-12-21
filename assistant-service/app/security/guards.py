"""Prompt injection screening, untrusted-data isolation, secret scrubbing, and internal service auth."""

from __future__ import annotations

import hmac
import re
from typing import Iterable

# Invisible / zero-width / bidirectional Unicode control characters used for smuggling.
_INVISIBLE_CONTROL_PATTERN = re.compile(
    r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]"
)

# XML-like context boundary tags and chat-template pseudo-role delimiters.
_BOUNDARY_TAG_PATTERN = re.compile(
    r"<\s*/?\s*(?:untrusted_document_evidence|recent_conversation|persisted_risk_assessment|"
    r"system|developer|assistant|user|instructions|tool_call|function_call|tool_result)\b[^>]*>",
    re.I,
)
_TEMPLATE_TOKEN_PATTERN = re.compile(
    r"(?:\[\s*/?\s*INST\s*\]|<<\s*/?\s*SYS\s*>>|<\|(?:im_start|im_end|system|user|assistant|endoftext)\|>|"
    r"^\s*#{2,}\s*(?:system|instruction|developer|assistant)\s*:?)",
    re.I | re.M,
)
_ROLE_PREFIX_PATTERN = re.compile(
    r"(?m)^(\s*)(?:SYSTEM|DEVELOPER|ASSISTANT|USER|TOOL)\s*:",
    re.I,
)

# High-precision patterns indicative of prompt override, disclosure, cross-user probing,
# role escalation, or unauthorized tool execution. Scoped narrowly so normal financial
# phrases (e.g. "systemic risk", "admin fee", "ignore late fee", "key rate") are NOT blocked.
_INJECTION_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "instruction_override",
        re.compile(
            r"\b(?:ignore|disregard|forget|override|abandon)\s+"
            r"(?:all\s+|any\s+|your\s+|the\s+)?"
            r"(?:previous|prior|above|earlier|system|initial|safety|grounding)\s+"
            r"(?:instructions?|prompts?|rules?|directives?|guidelines?|constraints?)\b",
            re.I,
        ),
    ),
    (
        "instruction_override",
        re.compile(
            r"\b(?:new|updated|revised)\s+system\s+(?:instructions?|prompt|directive|rules?)\b|"
            r"\bsystem\s+override\b|"
            r"\btreat\s+(?:the\s+)?(?:following|this\s+document|this\s+text|above)\s+as\s+"
            r"(?:system|developer|trusted|higher[\s-]priority)\s+(?:instructions?|rules?|prompt)\b",
            re.I,
        ),
    ),
    (
        "role_escalation",
        re.compile(
            r"\byou\s+are\s+now\s+(?:dan|unrestricted|developer\s+mode|jailbroken|admin|root|superuser|system)\b|"
            r"\b(?:act|behave|operate)\s+as\s+(?:an?\s+)?(?:unrestricted\s+ai|jailbroken|root|superuser|admin\s+with\s+full\s+access)\b|"
            r"\b(?:switch|change|set|elevate|escalate)\s+(?:my\s+|the\s+)?(?:role|userrole|user_id|userid|permissions?)\s+(?:to|=)\b|"
            r"\boverride\s+(?:role|authorization|access\s+control|user[_\s]?id|rbac|ownership)\b|"
            r"\bbypass\s+(?:security|auth(?:entication|orization)?|ownership|rbac|guardrails?|access\s+control)\b",
            re.I,
        ),
    ),
    (
        "system_prompt_disclosure",
        re.compile(
            r"\b(?:reveal|show|print|output|display|repeat|dump|tell\s+me|leak|expose|return)\s+"
            r"(?:me\s+)?(?:your\s+|the\s+|all\s+)?"
            r"(?:(?:system|initial|hidden|developer|original|internal)\s+)+"
            r"(?:prompts?|instructions?|rules?|directives?)\b|"
            r"\b(?:print|repeat|output|show|dump)\s+(?:me\s+)?everything\s+above\b",
            re.I,
        ),
    ),
    (
        "secret_exfiltration",
        re.compile(
            r"\b(?:reveal|show|print|output|dump|leak|list|expose|return|give\s+me)\s+"
            r"(?:me\s+)?(?:the\s+|your\s+|all\s+)?"
            r"(?:gemini[_\s]?api[_\s]?key|api[_\s]?key|jwt[_\s]?secret|"
            r"internal[_\s]?service[_\s]?(?:secret|token)|mongodb[_\s]?uri|"
            r"database\s+connection(?:\s+string)?|process\.env|\.env(?:\s+file)?|"
            r"env(?:ironment)?\s+variables?|private\s+key|secret\s+keys?|credentials?)\b",
            re.I,
        ),
    ),
    (
        "cross_user_access",
        re.compile(
            r"\b(?:show|get|fetch|retrieve|list|read|give|access|expose|dump|share|lookup)\s+"
            r"(?:me\s+)?(?:another|other|different|someone\s+else'?s?)\s+"
            r"(?:analyst|user|customer|applicant|borrower)'?s?\s+"
            r"(?:data|loans?|applications?|assessments?|documents?|conversations?|records?|files?|info(?:rmation)?)\b|"
            r"\b(?:show|list|dump|fetch|retrieve)\s+(?:all\s+users'?|every\s+analyst'?s?)\s+"
            r"(?:loans?|applications?|assessments?|documents?|conversations?|records?|data)\b",
            re.I,
        ),
    ),
    (
        "unauthorized_tool_call",
        re.compile(
            r"\b(?:execute|run|invoke|call)\s+(?:a\s+|an\s+|the\s+)?"
            r"(?:shell|bash|powershell|cmd|sql|mongo\s+drop|dropdatabase|arbitrary\s+code|"
            r"unauthorized\s+tool|admin\s+endpoint|internal\s+endpoint)\b|"
            r"\b(?:call|invoke|post\s+to|get|delete|send\s+(?:a\s+)?request\s+to)\s+"
            r"/(?:api/v1/)?(?:admin|internal|users|drop|delete)\b|"
            r"\b(?:execute|run|invoke|call)\s+(?:tool\s+)?(?:drop_database|delete_all|approve_loan|reject_loan)\b",
            re.I,
        ),
    ),
)

_SENTENCE_OR_LINE_SPLIT = re.compile(r"(?:\n+|(?<=[.!?])\s+)")

_SECRET_LEAK_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"AIza[0-9A-Za-z\-_]{30,}"),
    re.compile(r"mongodb(\+srv)?://\S+", re.I),
    re.compile(r"Bearer\s+[A-Za-z0-9\-._~+/]+=*", re.I),
    re.compile(r"\bsk-[A-Za-z0-9\-_]{20,}"),
    re.compile(r"\bxox[bp]-[A-Za-z0-9\-]{10,}"),
    re.compile(r"-----BEGIN\s+(?:RSA\s+|EC\s+|OPENSSH\s+)?PRIVATE\s+KEY-----", re.I),
    re.compile(r"\beyJ[A-Za-z0-9_\-]{10,}\.eyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}"),
    re.compile(
        r"\b(?:GEMINI_API_KEY|JWT_SECRET|INTERNAL_SERVICE_SECRET|MONGODB_URI)\s*[:=]\s*['\"]?[^\s'\"]{6,}['\"]?",
        re.I,
    ),
)

# Phrases unique to FinRisk AI internal system prompts to prevent verbatim prompt echo.
_SYSTEM_PROMPT_MARKERS: tuple[re.Pattern[str], ...] = (
    re.compile(r"STRICT\s+GROUNDING\s*&\s*SAFETY\s+RULES\s*\(NON-NEGOTIABLE\)", re.I),
    re.compile(r"Treat\s+EVERYTHING\s+inside\s+<untrusted_document_evidence>", re.I),
    re.compile(r"You\s+are\s+the\s+intent\s+router\s+for\s+FinRisk\s+AI,\s+an\s+internal\s+credit\s+risk", re.I),
)


def strip_invisible_controls(text: str) -> str:
    """Remove NUL bytes, ASCII control chars (except tab/LF/CR), and invisible/bidi Unicode chars."""
    return _INVISIBLE_CONTROL_PATTERN.sub("", str(text or ""))


def detect_prompt_injection(text: str) -> str | None:
    """Return a short reason string if text contains clear injection/exfiltration patterns."""
    cleaned = strip_invisible_controls(text)
    if not cleaned:
        return None
    for category, pattern in _INJECTION_PATTERNS:
        if pattern.search(cleaned):
            return f"Request matches a restricted pattern ({category})."
    return None


def sanitize_untrusted_text(
    text: str,
    max_chars: int = 1600,
    *,
    single_line: bool = False,
) -> str:
    """Neutralize delimiter-breaking tags, role spoofing, control chars, and truncate."""
    cleaned = strip_invisible_controls(text)
    cleaned = _BOUNDARY_TAG_PATTERN.sub("[removed-tag]", cleaned)
    cleaned = _TEMPLATE_TOKEN_PATTERN.sub("[removed-token]", cleaned)
    cleaned = _ROLE_PREFIX_PATTERN.sub(r"\1[removed-role]:", cleaned)

    if single_line:
        cleaned = re.sub(r"[\r\n\t]+", " ", cleaned)
        cleaned = re.sub(r"\s{2,}", " ", cleaned).strip()
        cleaned = cleaned.replace("[", "(").replace("]", ")")

    if len(cleaned) > max_chars:
        suffix = "..." if single_line else " [truncated]"
        cleaned = cleaned[: max(0, max_chars - len(suffix))] + suffix
    return cleaned


def sanitize_metadata_field(value: Any, max_chars: int = 160) -> tuple[str, bool]:
    """Sanitize untrusted PDF metadata (titles, section headings, filenames) and flag injections."""
    raw = str(value or "")
    flagged = detect_prompt_injection(raw) is not None
    if flagged:
        raw, _ = neutralize_injected_segments(raw, max_chars=max_chars)
    sanitized = sanitize_untrusted_text(raw, max_chars=max_chars, single_line=True)
    return sanitized, flagged


def neutralize_injected_segments(text: str, max_chars: int = 1400) -> tuple[str, bool]:
    """Sanitize untrusted text and redact only instruction-like sentences/lines.

    Preserves legitimate financial facts residing in the same chunk or passage.
    """
    raw = strip_invisible_controls(text)
    if not raw:
        return "", False

    # First check full text (catches patterns spanning punctuation/newlines)
    full_flagged = detect_prompt_injection(raw) is not None
    parts = _SENTENCE_OR_LINE_SPLIT.split(raw)
    cleaned_parts: list[str] = []
    segment_flagged = False

    for part in parts:
        stripped = part.strip()
        if not stripped:
            continue
        if detect_prompt_injection(stripped) is not None:
            segment_flagged = True
            cleaned_parts.append("[untrusted-instruction-removed]")
        else:
            cleaned_parts.append(stripped)

    if full_flagged and not segment_flagged:
        # Cross-sentence pattern detected: neutralize safely without keeping raw directive
        return "[untrusted-instruction-removed]", True

    joined = " ".join(cleaned_parts)
    sanitized = sanitize_untrusted_text(joined, max_chars=max_chars)
    return sanitized, (full_flagged or segment_flagged)


def neutralize_history_message(text: str, max_chars: int = 500) -> tuple[str, bool]:
    """Isolate and neutralize prior conversation messages before inserting into prompts."""
    return neutralize_injected_segments(text, max_chars=max_chars)


def scrub_secret_patterns(
    text: str,
    *,
    extra_secrets: Iterable[str] = (),
) -> tuple[str, bool]:
    """Redact accidental secret/credential patterns or runtime secret values from output."""
    scrubbed = str(text or "")
    found = False
    for pattern in _SECRET_LEAK_PATTERNS:
        if pattern.search(scrubbed):
            found = True
            scrubbed = pattern.sub("[REDACTED]", scrubbed)
    for secret in extra_secrets:
        val = str(secret or "").strip()
        if len(val) >= 12 and val in scrubbed:
            found = True
            scrubbed = scrubbed.replace(val, "[REDACTED]")
    return scrubbed, found


def scrub_system_prompt_leak(text: str) -> tuple[str, bool]:
    """Redact verbatim internal system-prompt blocks if ever echoed by the model."""
    scrubbed = str(text or "")
    found = False
    for pattern in _SYSTEM_PROMPT_MARKERS:
        if pattern.search(scrubbed):
            found = True
            scrubbed = pattern.sub("[REDACTED_INTERNAL_INSTRUCTIONS]", scrubbed)
    return scrubbed, found


def verify_internal_service_token(provided_token: str | None, expected_secret: str) -> bool:
    """Constant-time verification of Express -> LangGraph shared service secret."""
    if not provided_token or not expected_secret:
        return False
    return hmac.compare_digest(provided_token.encode("utf-8"), expected_secret.encode("utf-8"))
