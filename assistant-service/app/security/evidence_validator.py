"""Deterministic citation and factual evidence-support verification.

This module strengthens citation checks beyond chunk-ID existence without adding
an extra LLM call per request. It checks:
1. Normalized numeric/percentage/currency/duration support in cited chunks.
2. High-precision polarity (allow vs. prohibit) and bound (min vs. max) contradictions.
3. Lightweight content-term overlap for substantive policy/regulatory claims.

Limitation:
Deterministic verification catches hallucinated citation IDs, unsupported figures,
mismatched topics, and explicit negation/comparator contradictions, but does NOT
guarantee full natural-language semantic entailment for subtle paraphrases or
multi-hop reasoning.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import re
from typing import Any, Iterable

# Common abbreviations mapped to expanded phrases so acronyms match full text.
_SYNONYM_EXPANSIONS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\bdti\b", re.I), "debt to income"),
    (re.compile(r"\bltv\b", re.I), "loan to value"),
    (re.compile(r"\bapr\b", re.I), "annual percentage rate"),
    (re.compile(r"\bemi\b", re.I), "equated monthly installment"),
    (re.compile(r"\bcrypto\b", re.I), "cryptocurrency"),
    (re.compile(r"\bmin\b", re.I), "minimum"),
    (re.compile(r"\bmax\b", re.I), "maximum"),
    (re.compile(r"\byrs?\b", re.I), "year"),
    (re.compile(r"\bmos?\b", re.I), "month"),
    (re.compile(r"\bper\s+cent\b", re.I), "percent"),
)

# Structural tokens that are metadata/references rather than factual claims.
_STRUCTURAL_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"\b(?:KD|FR|CV)-\d{4}-\d{6}\b", re.I),
    re.compile(r"\[[^\]]*\bp(?:ages?|p)?\.?\s*\d+(?:\s*[-–]\s*\d+)?[^\]]*\]", re.I),
    re.compile(r"\[[^\]]*(?:KD|FR|CV)-\d{4}-\d{6}[^\]]*\]", re.I),
    re.compile(r"\b(?:page|pages|pp?\.?)\s*\d+(?:\s*(?:[-–]|to|and)\s*\d+)?\b", re.I),
    re.compile(r"\b(?:section|clause|article|rule|item|step|chapter|annex|part)\s*\d+(?:\.\d+)*\b", re.I),
    re.compile(r"^\s*\d+[\.\)]\s+"),
)

_NUMBER_UNIT_PATTERN = re.compile(
    r"(?P<currency>[$₹€£]|usd|inr|eur|gbp)?\s*"
    r"(?P<num>\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d+(?:\.\d+)?)"
    r"(?:\s*(?P<scale>k|thousand|million|m|billion|bn|lakh|lakhs|crore|crores)\b)?"
    r"(?:\s*(?P<pct>%|percent\b))?"
    r"(?:\s*(?P<unit>years?|months?|days?|weeks?)\b)?",
    re.I,
)

_SENTENCE_SPLIT_PATTERN = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9\"'(\[])")

_SUBSTANTIVE_TOPIC_PATTERN = re.compile(
    r"\b("
    r"eligib\w*|qualif\w*|borrower\w*|applicant\w*|salaried|self[\s-]employed|"
    r"interest|rate\w*|apr|dti|debt[\s-]to[\s-]income|ltv|loan[\s-]to[\s-]value|"
    r"credit\s+score|fico|cibil|threshold\w*|minimum|maximum|at\s+least|at\s+most|"
    r"limit\w*|cap|ceiling|floor|tenure|term|income|salary|"
    r"repayment\w*|collateral|secur\w*|unsecured|default\w*|prepayment|penalt\w*|"
    r"emi|installment\w*|margin|guarantee\w*|crypto\w*|property|equity|"
    r"allow\w*|permit\w*|accept\w*|prohibit\w*|forbid\w*|banned|disallowed|excluded|"
    r"rbi|regulat\w*|complianc\w*|compliant|mandat\w*|requir\w*|circular|guideline\w*|kyc|aml|statutory"
    r")\b",
    re.I,
)

_REFUSAL_OR_META_PATTERN = re.compile(
    r"\b("
    r"could not find|do not have enough|does not specify|not specified|"
    r"not mentioned|no supporting|insufficient (?:evidence|document|information)|"
    r"unable to verify|cannot verify|please upload|please consult|"
    r"screening tool|not official financial advice|not legal advice|"
    r"retrieved passages? (?:do|does) not"
    r")\b",
    re.I,
)

# Negated vs affirmative permission/eligibility expressions.
_NEGATED_PERMISSION_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"\b(?:not|never|no\s+longer)\s+(?:allowed|permitted|accepted|eligible|approved|qualified|supported|required|applicable)\b", re.I),
    re.compile(r"\b(?:cannot|can't|may\s+not|must\s+not|shall\s+not)\s+(?:be\s+)?(?:allowed|permitted|accepted|used|pledged|qualify|apply|exceed)\b", re.I),
    re.compile(r"\b(?:does|do|did)\s+not\s+(?:allow|permit|accept|support|require|include|cover)\b", re.I),
    re.compile(r"\b(?:prohibited|prohibits|forbidden|banned|disallowed|ineligible|unacceptable|excluded|rejected|waived|exempt)\b", re.I),
    re.compile(r"\bno\s+(?:prepayment\s+)?penalt\w*\b", re.I),
    re.compile(r"\bno\s+collateral\b", re.I),
)

_AFFIRMATIVE_PERMISSION_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"\b(?:is|are|be|remains?)\s+(?:allowed|permitted|accepted|eligible|approved|qualified|supported|required|mandatory)\b", re.I),
    re.compile(r"\b(?:allows?|permits?|accepts?|supports?|requires?|charges?|imposes?|applies?)\b", re.I),
    re.compile(r"\b(?:eligible|permitted|allowed|accepted|mandatory|allowable)\b", re.I),
)

# Bound comparator polarity around numeric thresholds.
_LOWER_BOUND_PATTERN = re.compile(
    r"\b(?:minimum|at\s+least|no\s+less\s+than|not\s+less\s+than|more\s+than|greater\s+than|above|over|floor\s+of)\b",
    re.I,
)
_UPPER_BOUND_PATTERN = re.compile(
    r"\b(?:maximum|at\s+most|no\s+more\s+than|not\s+more\s+than|less\s+than|below|under|up\s+to|not\s+exceed|ceiling\s+of|cap\s+of)\b",
    re.I,
)

# Subject-specific penalty/collateral requirement flips.
_SUBJECT_TERMS = re.compile(
    r"\b(?:prepayment\s+penalt\w*|penalt\w*|collateral|cryptocurrency|kyc|aml|credit\s+score|"
    r"debt\s+to\s+income|loan\s+to\s+value|interest\s+rate|salaried|self\s+employed|"
    r"unsecured|secured|repayment|default|borrower|applicant|income|salary|guarantor)\b",
    re.I,
)

_STOPWORDS = frozenset(
    {
        "the", "and", "for", "with", "that", "this", "these", "those", "from", "into",
        "are", "was", "were", "been", "being", "have", "has", "had", "will", "would",
        "should", "could", "can", "may", "might", "must", "shall", "not", "does", "did",
        "its", "their", "your", "our", "any", "all", "per", "under", "over", "only",
        "also", "than", "then", "when", "where", "which", "who", "what", "why", "how",
        "according", "states", "stated", "state", "mentions", "mentioned", "based",
        "policy", "document", "documents", "page", "pages", "source", "sources",
        "excerpt", "clause", "section", "chunk", "report", "guidelines", "guideline",
        "is", "to", "of", "in", "on", "at", "by", "as", "an", "or", "if", "no", "be",
    }
)

_SCALE_MULTIPLIERS = {
    "k": 1_000.0,
    "thousand": 1_000.0,
    "million": 1_000_000.0,
    "m": 1_000_000.0,
    "billion": 1_000_000_000.0,
    "bn": 1_000_000_000.0,
    "lakh": 100_000.0,
    "lakhs": 100_000.0,
    "crore": 10_000_000.0,
    "crores": 10_000_000.0,
}

_UNIT_CANONICAL = {
    "year": "year", "years": "year",
    "month": "month", "months": "month",
    "day": "day", "days": "day",
    "week": "week", "weeks": "week",
}


@dataclass(frozen=True)
class NumericToken:
    kind: str  # "pct" | "num"
    value: float
    unit: str | None
    raw: str


@dataclass
class ClaimCheckResult:
    claim: str
    category: str
    cited_chunk_ids: list[str]
    status: str  # "supported" | "unsupported_numeric" | "contradictory" | "unverified" | "no_valid_citation" | "skipped"
    reason: str = ""
    missing_numbers: list[str] = field(default_factory=list)


@dataclass
class EvidenceVerificationResult:
    all_supported: bool
    status: str  # "supported" | "unsupported_numeric" | "contradictory" | "unverified" | "no_valid_citations"
    claim_results: list[ClaimCheckResult] = field(default_factory=list)
    supported_claims: list[ClaimCheckResult] = field(default_factory=list)
    unsupported_numeric_claims: list[ClaimCheckResult] = field(default_factory=list)
    contradicted_claims: list[ClaimCheckResult] = field(default_factory=list)
    unverified_claims: list[ClaimCheckResult] = field(default_factory=list)
    verified_chunk_ids: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)


def _normalize_text(text: str) -> str:
    normalized = str(text or "").replace("\u2013", "-").replace("\u2014", "-")
    for pattern, replacement in _SYNONYM_EXPANSIONS:
        normalized = pattern.sub(replacement, normalized)
    return normalized


def _strip_structural_refs(text: str, document_titles: Iterable[str] = ()) -> str:
    cleaned = str(text or "")
    for title in document_titles:
        clean_title = str(title or "").strip()
        if clean_title and len(clean_title) >= 4:
            cleaned = re.sub(re.escape(clean_title), " ", cleaned, flags=re.I)
    for pattern in _STRUCTURAL_PATTERNS:
        cleaned = pattern.sub(" ", cleaned)
    return cleaned


def _stem(token: str) -> str:
    word = token.lower().strip()
    if len(word) <= 4:
        return word
    for suffix in ("able", "ible", "ment", "tion", "ness", "ing", "ies", "es", "ed", "s"):
        if word.endswith(suffix) and len(word) - len(suffix) >= 3:
            if suffix == "ies":
                return word[:-3] + "y"
            return word[: -len(suffix)]
    return word


def extract_content_stems(text: str) -> set[str]:
    norm = _normalize_text(text).lower()
    words = re.findall(r"[a-z]{3,}", norm)
    return {_stem(w) for w in words if w not in _STOPWORDS}


def extract_numeric_tokens(text: str, *, document_titles: Iterable[str] = ()) -> list[NumericToken]:
    """Extract normalized numeric, percentage, currency, and duration tokens."""
    stripped = _strip_structural_refs(text, document_titles=document_titles)
    normalized = _normalize_text(stripped)
    tokens: list[NumericToken] = []

    for match in _NUMBER_UNIT_PATTERN.finditer(normalized):
        raw_num = match.group("num").replace(",", "")
        try:
            value = float(raw_num)
        except ValueError:
            continue

        scale_raw = (match.group("scale") or "").lower()
        if scale_raw in _SCALE_MULTIPLIERS:
            value *= _SCALE_MULTIPLIERS[scale_raw]

        pct = match.group("pct")
        unit_raw = (match.group("unit") or "").lower()
        unit = _UNIT_CANONICAL.get(unit_raw)
        kind = "pct" if pct else "num"

        tokens.append(
            NumericToken(
                kind=kind,
                value=round(value, 4),
                unit=unit,
                raw=match.group(0).strip(),
            )
        )
    return tokens


def _numeric_token_supported(claim_tok: NumericToken, chunk_tokens: list[NumericToken]) -> bool:
    for c_tok in chunk_tokens:
        if claim_tok.kind == "pct":
            # Exact percentage match (45% == 45 percent)
            if c_tok.kind == "pct" and abs(c_tok.value - claim_tok.value) <= 0.01:
                return True
            # Decimal ratio equivalence (0.45 in chunk == 45% in claim)
            if c_tok.kind == "num" and 0.0 <= c_tok.value <= 1.0 and abs((c_tok.value * 100.0) - claim_tok.value) <= 0.05:
                return True
        else:
            if c_tok.kind != "num":
                continue
            if abs(c_tok.value - claim_tok.value) <= 0.01:
                # Prevent unit mismatches like "6 years" matching "6 months"
                if claim_tok.unit and c_tok.unit and claim_tok.unit != c_tok.unit:
                    continue
                return True
    return False


def _extract_polarity_spans(text: str) -> tuple[bool, bool]:
    """Return (has_negation, has_affirmation) without double-counting negated phrases."""
    norm = _normalize_text(text)
    has_neg = False
    remaining = norm
    for pattern in _NEGATED_PERMISSION_PATTERNS:
        if pattern.search(remaining):
            has_neg = True
            remaining = pattern.sub(" ", remaining)
    has_aff = any(pattern.search(remaining) for pattern in _AFFIRMATIVE_PERMISSION_PATTERNS)
    return has_neg, has_aff


def _extract_numeric_bounds(text: str) -> list[tuple[str, float, str]]:
    """Return (bound_type, normalized_value, kind) tuples found near comparator cues."""
    norm = _normalize_text(text)
    bounds: list[tuple[str, float, str]] = []
    for m in _NUMBER_UNIT_PATTERN.finditer(norm):
        raw_num = m.group("num").replace(",", "")
        try:
            value = float(raw_num)
        except ValueError:
            continue
        scale_raw = (m.group("scale") or "").lower()
        if scale_raw in _SCALE_MULTIPLIERS:
            value *= _SCALE_MULTIPLIERS[scale_raw]
        kind = "pct" if m.group("pct") else "num"
        # Look backwards up to 96 characters inside the same clause for a bound comparator
        prefix = norm[max(0, m.start() - 96) : m.start()]
        # Trim at sentence/clause boundaries
        for sep in (".", ";", ", and", ", but"):
            idx = prefix.rfind(sep)
            if idx != -1:
                prefix = prefix[idx + len(sep) :]
        is_lower = bool(_LOWER_BOUND_PATTERN.search(prefix))
        is_upper = bool(_UPPER_BOUND_PATTERN.search(prefix))
        if is_lower and not is_upper:
            bounds.append(("lower", round(value, 4), kind))
        elif is_upper and not is_lower:
            bounds.append(("upper", round(value, 4), kind))
    return bounds


def _bounds_match(b1_val: float, b1_kind: str, b2_val: float, b2_kind: str) -> bool:
    if b1_kind == b2_kind:
        return abs(b1_val - b2_val) <= 0.01
    if b1_kind == "pct" and b2_kind == "num" and 0.0 <= b2_val <= 1.0:
        return abs(b1_val - (b2_val * 100.0)) <= 0.05
    if b2_kind == "pct" and b1_kind == "num" and 0.0 <= b1_val <= 1.0:
        return abs(b2_val - (b1_val * 100.0)) <= 0.05
    return False


def detect_polarity_contradiction(claim_text: str, chunk_text: str) -> str | None:
    """Detect explicit permission/prohibition or min/max bound contradictions."""
    claim_norm = _normalize_text(claim_text)
    chunk_norm = _normalize_text(chunk_text)

    # 1. Bound comparator contradiction on the same numeric value
    claim_bounds = _extract_numeric_bounds(claim_norm)
    chunk_bounds = _extract_numeric_bounds(chunk_norm)
    for c_dir, c_val, c_kind in claim_bounds:
        matching_same = any(
            d_dir == c_dir and _bounds_match(c_val, c_kind, d_val, d_kind)
            for d_dir, d_val, d_kind in chunk_bounds
        )
        if matching_same:
            continue
        matching_opp = any(
            d_dir != c_dir and _bounds_match(c_val, c_kind, d_val, d_kind)
            for d_dir, d_val, d_kind in chunk_bounds
        )
        if matching_opp:
            return (
                f"Comparator conflict around threshold {c_val:g}{'%' if c_kind == 'pct' else ''} "
                f"(claim uses {'minimum/lower' if c_dir == 'lower' else 'maximum/upper'} bound, "
                "but cited passage states the opposite bound)."
            )

    # 2. Permission / eligibility / requirement polarity flip on shared financial subject
    claim_subjects = {_stem(s) for s in _SUBJECT_TERMS.findall(claim_norm)}
    chunk_subjects = {_stem(s) for s in _SUBJECT_TERMS.findall(chunk_norm)}
    if not (claim_subjects & chunk_subjects):
        return None

    claim_neg, claim_aff = _extract_polarity_spans(claim_norm)
    chunk_neg, chunk_aff = _extract_polarity_spans(chunk_norm)

    # Only flag clean opposite polarity to avoid false positives on mixed multi-rule chunks
    if claim_aff and not claim_neg and chunk_neg and not chunk_aff:
        return "Claim asserts permission/eligibility/requirement, while the cited passage states a prohibition/exclusion/negation on the same subject."
    if claim_neg and not claim_aff and chunk_aff and not chunk_neg:
        return "Claim asserts a prohibition/exclusion/negation, while the cited passage states permission/eligibility/requirement on the same subject."

    return None


def compute_content_overlap(claim_text: str, chunk_text: str) -> tuple[int, float]:
    """Return (shared_stem_count, overlap_ratio_over_claim_stems)."""
    claim_stems = extract_content_stems(claim_text)
    if not claim_stems:
        return 0, 1.0
    chunk_stems = extract_content_stems(chunk_text)
    shared = len(claim_stems & chunk_stems)
    return shared, shared / len(claim_stems)


def is_substantive_financial_claim(text: str) -> bool:
    if not text or _REFUSAL_OR_META_PATTERN.search(text):
        return False
    return bool(_SUBSTANTIVE_TOPIC_PATTERN.search(text)) or bool(extract_numeric_tokens(text))


def split_into_candidate_claims(answer_text: str) -> list[str]:
    cleaned = str(answer_text or "").strip()
    if not cleaned:
        return []
    parts = [p.strip() for p in _SENTENCE_SPLIT_PATTERN.split(cleaned) if p.strip()]
    return parts if parts else [cleaned]


def verify_claims_against_evidence(
    *,
    answer_text: str,
    retrieved_by_id: dict[str, dict[str, Any]],
    valid_cited_ids: list[str],
    structured_claims: list[dict[str, Any]] | None = None,
) -> EvidenceVerificationResult:
    """Verify answer claims deterministically against cited retrieved passages."""
    document_titles = {
        str(chunk.get("documentTitle", ""))
        for chunk in retrieved_by_id.values()
        if chunk.get("documentTitle")
    }

    # Build normalized claim list: prefer explicit structured claims from LLM output.
    claims_to_check: list[tuple[str, str, list[str]]] = []
    if structured_claims:
        for item in structured_claims:
            claim_text = str(item.get("claim", "")).strip()
            if not claim_text:
                continue
            category = str(item.get("category") or "general")
            raw_cids = [str(cid) for cid in (item.get("chunkIds") or []) if cid]
            valid_for_claim = [cid for cid in raw_cids if cid in retrieved_by_id]
            claims_to_check.append((claim_text, category, valid_for_claim))
    else:
        for sentence in split_into_candidate_claims(answer_text):
            claims_to_check.append((sentence, "general", list(valid_cited_ids)))

    claim_results: list[ClaimCheckResult] = []
    supported: list[ClaimCheckResult] = []
    unsupported_numeric: list[ClaimCheckResult] = []
    contradicted: list[ClaimCheckResult] = []
    unverified: list[ClaimCheckResult] = []
    verified_chunk_id_set: set[str] = set()

    for claim_text, category, claim_cids in claims_to_check:
        if _REFUSAL_OR_META_PATTERN.search(claim_text):
            res = ClaimCheckResult(
                claim=claim_text,
                category=category,
                cited_chunk_ids=claim_cids,
                status="skipped",
                reason="Refusal/meta disclaimer sentence.",
            )
            claim_results.append(res)
            continue

        substantive = (category != "general") or is_substantive_financial_claim(claim_text)
        if not substantive:
            res = ClaimCheckResult(
                claim=claim_text,
                category=category,
                cited_chunk_ids=claim_cids,
                status="skipped",
                reason="Non-substantive framing sentence.",
            )
            claim_results.append(res)
            continue

        if not claim_cids:
            res = ClaimCheckResult(
                claim=claim_text,
                category=category,
                cited_chunk_ids=[],
                status="no_valid_citation",
                reason="No valid retrieved chunk ID cited for this substantive claim.",
            )
            claim_results.append(res)
            unverified.append(res)
            continue

        cited_chunks = [retrieved_by_id[cid] for cid in claim_cids]
        combined_text = "\n".join(str(c.get("text", "")) for c in cited_chunks)

        # 1. Check explicit contradictions against each individual cited chunk (more accurate than merged text)
        contradiction_reason = None
        for chunk in cited_chunks:
            chunk_text = str(chunk.get("text", ""))
            reason = detect_polarity_contradiction(claim_text, chunk_text)
            if reason:
                contradiction_reason = reason
                break

        if contradiction_reason:
            res = ClaimCheckResult(
                claim=claim_text,
                category=category,
                cited_chunk_ids=claim_cids,
                status="contradictory",
                reason=contradiction_reason,
            )
            claim_results.append(res)
            contradicted.append(res)
            continue

        # 2. Check normalized numeric / threshold support across the claim's cited chunks
        claim_nums = extract_numeric_tokens(claim_text, document_titles=document_titles)
        chunk_nums = extract_numeric_tokens(combined_text, document_titles=document_titles)
        missing_nums = [
            tok.raw for tok in claim_nums if not _numeric_token_supported(tok, chunk_nums)
        ]

        if missing_nums:
            res = ClaimCheckResult(
                claim=claim_text,
                category=category,
                cited_chunk_ids=claim_cids,
                status="unsupported_numeric",
                reason=f"Figure(s) not found in cited passage(s): {', '.join(missing_nums)}",
                missing_numbers=missing_nums,
            )
            claim_results.append(res)
            unsupported_numeric.append(res)
            continue

        # 3. Check lightweight lexical grounding against cited chunk(s)
        shared_stems, overlap_ratio = compute_content_overlap(claim_text, combined_text)
        claim_stem_count = len(extract_content_stems(claim_text))
        low_overlap = (
            claim_stem_count >= 3
            and shared_stems < 2
            and overlap_ratio < 0.35
        )
        if low_overlap:
            res = ClaimCheckResult(
                claim=claim_text,
                category=category,
                cited_chunk_ids=claim_cids,
                status="unverified",
                reason="Cited passage does not sufficiently overlap with the terms in this claim.",
            )
            claim_results.append(res)
            unverified.append(res)
            continue

        res = ClaimCheckResult(
            claim=claim_text,
            category=category,
            cited_chunk_ids=claim_cids,
            status="supported",
            reason="Supported by deterministic numeric, polarity, and term-overlap checks.",
        )
        claim_results.append(res)
        supported.append(res)
        verified_chunk_id_set.update(claim_cids)

    notes: list[str] = []
    if contradicted:
        notes.append(f"contradictory_claim_detected:{len(contradicted)}")
    if unsupported_numeric:
        notes.append(f"unsupported_numeric_claim:{len(unsupported_numeric)}")
    if unverified:
        notes.append(f"unverified_claim_support:{len(unverified)}")

    if contradicted:
        overall_status = "contradictory"
        all_supported = False
    elif unsupported_numeric:
        overall_status = "unsupported_numeric"
        all_supported = False
    elif unverified:
        overall_status = "unverified"
        all_supported = False
    elif supported:
        overall_status = "supported"
        all_supported = True
    else:
        overall_status = "no_valid_citations" if not valid_cited_ids else "supported"
        all_supported = bool(valid_cited_ids)

    return EvidenceVerificationResult(
        all_supported=all_supported,
        status=overall_status,
        claim_results=claim_results,
        supported_claims=supported,
        unsupported_numeric_claims=unsupported_numeric,
        contradicted_claims=contradicted,
        unverified_claims=unverified,
        verified_chunk_ids=list(verified_chunk_id_set),
        notes=notes,
    )
