"""Typed LangGraph state containing zero secrets or unnecessary applicant PII."""

from __future__ import annotations

from typing import Any, TypedDict


class AssistantState(TypedDict, total=False):
    conversation_id: str
    user_id: str
    user_role: str
    user_query: str
    conversation_history: list[dict[str, str]]
    application_id_hint: str | None
    document_id_filter: str | None
    intent: str
    search_query: str
    needs_policy_evidence: bool
    needs_risk_assessment: bool
    retrieved_chunks: list[dict[str, Any]]
    risk_assessment_context: dict[str, Any] | None
    tool_results: dict[str, Any]
    assembled_context: str
    draft_answer: str
    citations: list[dict[str, Any]]
    suggested_follow_ups: list[str]
    evidence_sufficient: bool
    evidence_status: str
    validation_status: str
    final_answer: str
    used_retrieval: bool
    used_risk_tools: bool
    tool_call_count: int
    error_state: str | None
