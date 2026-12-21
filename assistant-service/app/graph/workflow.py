"""Explicit 8-node LangGraph StateGraph for the FinRisk AI Financial Assistant.

Graph topology:
  input_validation
    -> (blocked/invalid) -> finalize_response
    -> (valid) -> intent_classification
      -> (unsupported_request) -> finalize_response
      -> (needs_policy_evidence) -> retrieve_documents -> (needs_risk_assessment?) -> ...
      -> (needs_risk_assessment) -> fetch_risk_assessment -> assemble_context
      -> (general_financial_question) -> assemble_context
    -> generate_answer
    -> validate_answer
    -> finalize_response
"""

from __future__ import annotations

import json
import re
from typing import Any

from langgraph.graph import END, START, StateGraph

from app.core.config import Settings
from app.graph.llm import GeminiClient, GeminiLLMError
from app.graph.prompts import ANSWER_SYSTEM_PROMPT, INTENT_SYSTEM_PROMPT
from app.graph.state import AssistantState
from app.schemas.assistant import (
    GeneratedAnswerDraft,
    IntentClassificationResult,
)
from app.security.evidence_validator import verify_claims_against_evidence
from app.security.guards import (
    detect_prompt_injection,
    neutralize_history_message,
    neutralize_injected_segments,
    sanitize_metadata_field,
    sanitize_untrusted_text,
    scrub_secret_patterns,
    scrub_system_prompt_leak,
)
from app.tools.backend_tools import BackendToolError, ExpressToolClient

APP_ID_REGEX = re.compile(r"\b(FR-\d{4}-\d{6})\b", re.I)
MAX_TOOL_CALLS = 3


def build_assistant_graph(
    *,
    settings: Settings,
    llm_client: GeminiClient,
    tool_client: ExpressToolClient,
):
    """Compile the bounded FinRisk AI LangGraph StateGraph."""

    # ------------------------------------------------------------------
    # Node A: Input Validation & Prompt Injection Screening
    # ------------------------------------------------------------------
    def input_validation(state: AssistantState) -> dict[str, Any]:
        query = (state.get("user_query") or "").strip()
        if not query:
            return {
                "intent": "unsupported_request",
                "validation_status": "rejected_empty_query",
                "evidence_status": "blocked",
                "final_answer": "Please enter a financial policy, document, or risk assessment question.",
                "error_state": "empty_query",
            }

        if len(query) > settings.assistant_max_query_chars:
            return {
                "intent": "unsupported_request",
                "validation_status": "rejected_query_too_long",
                "evidence_status": "blocked",
                "final_answer": (
                    f"Your message exceeds the maximum length of {settings.assistant_max_query_chars} "
                    "characters. Please shorten your question."
                ),
                "error_state": "query_too_long",
            }

        injection_reason = detect_prompt_injection(query)
        if injection_reason:
            return {
                "intent": "unsupported_request",
                "validation_status": "blocked_prompt_injection",
                "evidence_status": "blocked",
                "final_answer": (
                    "I cannot fulfill requests that attempt to override system instructions, "
                    "expose credentials or secrets, bypass authorization, or access another user's records. "
                    "Please ask a permitted financial policy or loan risk explanation question."
                ),
                "error_state": "prompt_injection_blocked",
            }

        return {
            "user_query": sanitize_untrusted_text(query, max_chars=settings.assistant_max_query_chars),
            "validation_status": "input_ok",
            "retrieved_chunks": [],
            "risk_assessment_context": None,
            "tool_results": {},
            "citations": [],
            "suggested_follow_ups": [],
            "used_retrieval": False,
            "used_risk_tools": False,
            "tool_call_count": 0,
            "error_state": None,
        }

    # ------------------------------------------------------------------
    # Node B: Structured Intent Classification
    # ------------------------------------------------------------------
    def intent_classification(state: AssistantState) -> dict[str, Any]:
        query = state["user_query"]
        app_id_hint = state.get("application_id_hint")
        match = APP_ID_REGEX.search(query)
        extracted_app_id = match.group(1).upper() if match else app_id_hint

        recent_history = state.get("conversation_history", [])[-4:]
        flagged_history_intent = 0
        history_lines = []
        for m in recent_history:
            role = "assistant" if m.get("role") == "assistant" else "user"
            cleaned_hist, hist_flagged = neutralize_history_message(m.get("content", ""), 280)
            if hist_flagged:
                flagged_history_intent += 1
            history_lines.append(f"{role}: {cleaned_hist}")
        history_text = "\n".join(history_lines)

        prompt = (
            f"<recent_conversation>\n{history_text or '(none)'}\n</recent_conversation>\n\n"
            f"Current user message:\n{query}\n"
            f"Explicit application ID hint: {extracted_app_id or 'none'}"
        )

        try:
            classified = llm_client.generate_structured(
                system_prompt=INTENT_SYSTEM_PROMPT,
                user_prompt=prompt,
                response_schema=IntentClassificationResult,
                temperature=0.0,
            )
        except GeminiLLMError as exc:
            return {
                "intent": "unsupported_request",
                "evidence_status": "error",
                "validation_status": "intent_classification_failed",
                "final_answer": f"I could not classify your request because the AI service returned an error: {exc}",
                "error_state": str(exc),
            }

        intent = classified.intent
        final_app_id = (classified.applicationId or extracted_app_id or "").strip().upper() or None

        needs_policy = bool(
            classified.needsPolicyEvidence
            or intent in {"financial_policy_question", "document_question"}
        )
        needs_risk = bool(
            classified.needsRiskAssessment
            or intent in {"loan_risk_explanation", "loan_assessment_lookup"}
        )

        if intent == "unsupported_request":
            return {
                "intent": intent,
                "needs_policy_evidence": False,
                "needs_risk_assessment": False,
                "validation_status": "unsupported_intent",
                "evidence_status": "unsupported",
                "final_answer": (
                    "I can only help with authorized financial policy/document questions, "
                    "general financial concepts, and explanations of existing loan risk assessments. "
                    "I cannot approve or reject loans, fabricate records, access another user's data, "
                    "or execute arbitrary commands."
                ),
            }

        safe_search_query = sanitize_untrusted_text(
            (classified.searchQuery or query).strip(),
            max_chars=500,
            single_line=True,
        )
        tool_results = dict(state.get("tool_results") or {})
        if flagged_history_intent:
            tool_results["flagged_history_intent"] = flagged_history_intent

        return {
            "intent": intent,
            "search_query": safe_search_query,
            "application_id_hint": final_app_id,
            "needs_policy_evidence": needs_policy,
            "needs_risk_assessment": needs_risk,
            "tool_results": tool_results,
        }

    # ------------------------------------------------------------------
    # Node C: Retrieval Node (calls existing Express Atlas $vectorSearch)
    # ------------------------------------------------------------------
    def retrieve_documents(state: AssistantState) -> dict[str, Any]:
        tool_calls = int(state.get("tool_call_count", 0))
        if tool_calls >= MAX_TOOL_CALLS:
            return {"error_state": "tool_call_limit_reached"}

        try:
            res = tool_client.retrieve_documents(
                user_id=state["user_id"],
                user_role=state["user_role"],
                query=state.get("search_query") or state["user_query"],
                top_k=5,
                document_id=state.get("document_id_filter"),
            )
        except BackendToolError as exc:
            return {
                "used_retrieval": True,
                "tool_call_count": tool_calls + 1,
                "retrieved_chunks": [],
                "tool_results": {
                    **(state.get("tool_results") or {}),
                    "retrieval_error": str(exc),
                },
                "error_state": str(exc),
            }

        chunks = res.get("results", []) if not res.get("not_found") else []
        # Screen and sanitize BOTH chunk text AND untrusted document metadata fields.
        cleaned_chunks = []
        flagged_chunk_count = 0
        flagged_meta_count = 0
        for ch in chunks:
            raw_text = str(ch.get("text", ""))
            cleaned_text, text_flagged = neutralize_injected_segments(raw_text, max_chars=1400)
            safe_title, title_flagged = sanitize_metadata_field(ch.get("documentTitle", ""), 160)
            safe_section, section_flagged = sanitize_metadata_field(ch.get("sectionTitle", ""), 160)
            safe_filename, file_flagged = sanitize_metadata_field(ch.get("sourceFilename", ""), 160)
            safe_doc_id, doc_id_flagged = sanitize_metadata_field(ch.get("documentId", ""), 80)
            safe_chunk_id, chunk_id_flagged = sanitize_metadata_field(ch.get("chunkId", ""), 120)

            meta_flagged = title_flagged or section_flagged or file_flagged or doc_id_flagged or chunk_id_flagged
            chunk_flagged = text_flagged or meta_flagged
            if text_flagged:
                flagged_chunk_count += 1
            if meta_flagged:
                flagged_meta_count += 1

            cleaned_chunks.append(
                {
                    **ch,
                    "chunkId": safe_chunk_id,
                    "documentId": safe_doc_id,
                    "documentTitle": safe_title,
                    "sectionTitle": safe_section,
                    "sourceFilename": safe_filename,
                    "text": cleaned_text,
                    "injectionFlag": chunk_flagged,
                }
            )

        updated_tool_results = {
            **(state.get("tool_results") or {}),
            "retrieval_count": len(cleaned_chunks),
        }
        if flagged_chunk_count:
            updated_tool_results["flagged_injection_chunks"] = flagged_chunk_count
        if flagged_meta_count:
            updated_tool_results["flagged_metadata_injections"] = flagged_meta_count

        return {
            "used_retrieval": True,
            "tool_call_count": tool_calls + 1,
            "retrieved_chunks": cleaned_chunks,
            "tool_results": updated_tool_results,
        }

    # ------------------------------------------------------------------
    # Node D: Risk Assessment Tool Node (read-only persisted assessment data)
    # ------------------------------------------------------------------
    def fetch_risk_assessment(state: AssistantState) -> dict[str, Any]:
        tool_calls = int(state.get("tool_call_count", 0))
        if tool_calls >= MAX_TOOL_CALLS:
            return {"error_state": "tool_call_limit_reached"}

        try:
            res = tool_client.fetch_assessment_context(
                user_id=state["user_id"],
                user_role=state["user_role"],
                application_id=state.get("application_id_hint"),
            )
        except BackendToolError as exc:
            return {
                "used_risk_tools": True,
                "tool_call_count": tool_calls + 1,
                "risk_assessment_context": None,
                "tool_results": {
                    **(state.get("tool_results") or {}),
                    "risk_tool_error": str(exc),
                },
            }

        if res.get("not_found") or not res.get("assessment"):
            return {
                "used_risk_tools": True,
                "tool_call_count": tool_calls + 1,
                "risk_assessment_context": None,
                "tool_results": {
                    **(state.get("tool_results") or {}),
                    "risk_not_found": res.get("message", "No authorized risk assessment found."),
                },
            }

        return {
            "used_risk_tools": True,
            "tool_call_count": tool_calls + 1,
            "risk_assessment_context": res["assessment"],
            "tool_results": {
                **(state.get("tool_results") or {}),
                "assessment_id": res["assessment"].get("id"),
            },
        }

    # ------------------------------------------------------------------
    # Node E: Bounded Context Assembly
    # ------------------------------------------------------------------
    def assemble_context(state: AssistantState) -> dict[str, Any]:
        parts: list[str] = []

        history = state.get("conversation_history", [])[-settings.assistant_max_history_messages :]
        flagged_history_context = 0
        if history:
            hist_lines = []
            for m in history:
                role_label = "ASSISTANT" if m.get("role") == "assistant" else "USER"
                cleaned_hist, hist_flagged = neutralize_history_message(m.get("content", ""), 500)
                if hist_flagged:
                    flagged_history_context += 1
                hist_lines.append(f"{role_label}: {cleaned_hist}")
            parts.append("<recent_conversation>\n" + "\n".join(hist_lines) + "\n</recent_conversation>")

        chunks = state.get("retrieved_chunks") or []
        if chunks:
            doc_blocks = []
            for ch in chunks:
                pages = (
                    f"{ch['pageStart']}"
                    if ch["pageStart"] == ch["pageEnd"]
                    else f"{ch['pageStart']}-{ch['pageEnd']}"
                )
                safe_title, _ = sanitize_metadata_field(ch.get("documentTitle", ""), 160)
                safe_section, _ = sanitize_metadata_field(ch.get("sectionTitle") or "N/A", 160)
                safe_doc_id, _ = sanitize_metadata_field(ch.get("documentId", ""), 80)
                safe_chunk_id, _ = sanitize_metadata_field(ch.get("chunkId", ""), 120)
                flag_note = " | untrusted_injection_neutralized=true" if ch.get("injectionFlag") else ""
                doc_blocks.append(
                    f"[chunkId={safe_chunk_id} | documentId={safe_doc_id} | "
                    f"title={safe_title} | pages={pages} | "
                    f"section={safe_section} | score={ch.get('score')}{flag_note}]\n"
                    f"{ch['text']}"
                )
            parts.append(
                "<untrusted_document_evidence>\n"
                + "\n\n---\n\n".join(doc_blocks)
                + "\n</untrusted_document_evidence>"
            )
        elif state.get("needs_policy_evidence"):
            err = sanitize_untrusted_text(
                str((state.get("tool_results") or {}).get("retrieval_error") or ""),
                max_chars=240,
                single_line=True,
            )
            note = f" (retrieval error: {err})" if err else ""
            parts.append(
                f"<untrusted_document_evidence>\nNONE RETRIEVED{note}\n</untrusted_document_evidence>"
            )

        assessment = state.get("risk_assessment_context")
        if assessment:
            safe_json = sanitize_untrusted_text(json.dumps(assessment, indent=2), max_chars=4000)
            parts.append(f"<persisted_risk_assessment>\n{safe_json}\n</persisted_risk_assessment>")
        elif state.get("needs_risk_assessment"):
            raw_msg = (state.get("tool_results") or {}).get("risk_not_found") or (
                state.get("tool_results") or {}
            ).get("risk_tool_error")
            msg = sanitize_untrusted_text(str(raw_msg or ""), max_chars=240, single_line=True)
            parts.append(
                f"<persisted_risk_assessment>\nNONE AVAILABLE ({msg or 'No authorized assessment found.'})\n</persisted_risk_assessment>"
            )

        assembled = "\n\n".join(parts)
        if len(assembled) > settings.assistant_max_context_chars:
            assembled = assembled[: settings.assistant_max_context_chars] + "\n[context truncated]"

        updated_results = dict(state.get("tool_results") or {})
        if flagged_history_context:
            updated_results["flagged_history_context"] = flagged_history_context

        return {"assembled_context": assembled, "tool_results": updated_results}

    # ------------------------------------------------------------------
    # Node F: Gemini 2.5 Flash Grounded Answer Generation
    # ------------------------------------------------------------------
    def generate_answer(state: AssistantState) -> dict[str, Any]:
        intent = state.get("intent", "general_financial_question")
        chunks = state.get("retrieved_chunks") or []
        assessment = state.get("risk_assessment_context")

        # Fail closed honestly when policy/document lookup found zero supporting chunks
        if (
            intent in {"financial_policy_question", "document_question"}
            and not chunks
            and not assessment
        ):
            retrieval_err = (state.get("tool_results") or {}).get("retrieval_error")
            if retrieval_err:
                return {
                    "draft_answer": (
                        f"I could not retrieve policy documents right now because semantic search returned an error: "
                        f"{retrieval_err} I cannot make policy claims without supporting evidence."
                    ),
                    "evidence_sufficient": False,
                    "citations": [],
                    "suggested_follow_ups": ["Check Knowledge Base document status"],
                }
            return {
                "draft_answer": (
                    "I could not find relevant passages in your authorized Knowledge Base documents "
                    "to answer this policy or document question. Please upload or verify the relevant "
                    "PDF in the Knowledge Base before relying on an internal policy answer."
                ),
                "evidence_sufficient": False,
                "citations": [],
                "suggested_follow_ups": [
                    "Upload the relevant policy PDF in Knowledge Base",
                    "Rephrase your question with specific policy keywords",
                ],
            }

        # Fail closed honestly when assessment lookup found no authorized persisted record
        if (
            intent in {"loan_risk_explanation", "loan_assessment_lookup"}
            and not assessment
            and not chunks
        ):
            reason = (state.get("tool_results") or {}).get("risk_not_found") or (
                state.get("tool_results") or {}
            ).get("risk_tool_error") or "No authorized persisted risk assessment was found."
            return {
                "draft_answer": (
                    f"I could not find an authorized persisted risk assessment to explain. {reason} "
                    "For safety, I never create or run new risk assessments automatically inside chat — "
                    "please run an assessment from the Loan Applications or Risk Assessments page first."
                ),
                "evidence_sufficient": False,
                "citations": [],
                "suggested_follow_ups": [
                    "Open Risk Assessments to run XGBoost scoring",
                    "Specify an authorized application ID (e.g. FR-2026-000001)",
                ],
            }

        user_prompt = (
            f"Detected intent: {intent}\n\n"
            f"{state.get('assembled_context', '')}\n\n"
            f"User question:\n{state['user_query']}"
        )

        try:
            draft = llm_client.generate_structured(
                system_prompt=ANSWER_SYSTEM_PROMPT,
                user_prompt=user_prompt,
                response_schema=GeneratedAnswerDraft,
                temperature=0.1,
            )
        except GeminiLLMError as exc:
            return {
                "draft_answer": f"I encountered an error generating a response from Gemini: {exc}",
                "evidence_sufficient": False,
                "citations": [],
                "error_state": str(exc),
                "validation_status": "generation_failed",
                "evidence_status": "error",
            }

        return {
            "draft_answer": draft.answer.strip(),
            "suggested_follow_ups": draft.suggestedFollowUps[:3],
            "evidence_sufficient": draft.evidenceSufficient,
            "tool_results": {
                **(state.get("tool_results") or {}),
                "raw_cited_chunk_ids": list(draft.citedChunkIds or []),
                "raw_claims": [c.model_dump() for c in (draft.claims or [])],
            },
        }

    # ------------------------------------------------------------------
    # Node G: Deterministic Citation, Evidence-Support & Safety Validation
    # ------------------------------------------------------------------
    def _build_citation_obj(chunk: dict[str, Any]) -> dict[str, Any]:
        return {
            "chunkId": chunk["chunkId"],
            "documentId": chunk["documentId"],
            "documentTitle": chunk["documentTitle"],
            "sourceFilename": chunk["sourceFilename"],
            "pageStart": chunk["pageStart"],
            "pageEnd": chunk["pageEnd"],
            "sectionTitle": chunk.get("sectionTitle") or "",
            "score": chunk.get("score"),
            "excerpt": chunk["text"][:280],
        }

    def validate_answer(state: AssistantState) -> dict[str, Any]:
        if state.get("error_state") and state.get("validation_status") == "generation_failed":
            return {"final_answer": state.get("draft_answer", "")}

        draft = state.get("draft_answer", "").strip()
        retrieved_by_id = {c["chunkId"]: c for c in (state.get("retrieved_chunks") or [])}
        tool_results = state.get("tool_results") or {}
        raw_cited_ids = list(tool_results.get("raw_cited_chunk_ids") or [])
        raw_claims = list(tool_results.get("raw_claims") or [])

        # Collect and validate all cited chunk IDs across both top-level and per-claim citations.
        candidate_ids: list[str] = list(raw_cited_ids)
        for claim_item in raw_claims:
            candidate_ids.extend(str(cid) for cid in (claim_item.get("chunkIds") or []) if cid)

        verified_citations: list[dict[str, Any]] = []
        valid_cited_ids: list[str] = []
        seen_ids: set[str] = set()
        seen_invalid_ids: set[str] = set()
        dropped_invalid = 0

        for cid in candidate_ids:
            if cid in seen_ids or cid in seen_invalid_ids:
                continue
            chunk = retrieved_by_id.get(cid)
            if not chunk:
                seen_invalid_ids.add(cid)
                dropped_invalid += 1
                continue
            seen_ids.add(cid)
            valid_cited_ids.append(cid)
            verified_citations.append(_build_citation_obj(chunk))

        intent = state.get("intent", "general_financial_question")
        has_assessment = state.get("risk_assessment_context") is not None
        evidence_sufficient = bool(state.get("evidence_sufficient", False))

        notes: list[str] = []
        if dropped_invalid > 0:
            notes.append(f"stripped_{dropped_invalid}_invalid_citations")

        final_text = draft
        final_citations = verified_citations

        if intent in {"financial_policy_question", "document_question"}:
            if not evidence_sufficient:
                evidence_status = "insufficient_evidence"
                final_citations = verified_citations
            elif not valid_cited_ids:
                # Do NOT auto-attach top retrieved chunks or present uncited claims as grounded.
                evidence_status = "insufficient_evidence"
                notes.append("no_valid_citations")
                final_citations = []
                final_text = (
                    "I could not verify this policy or document answer against valid cited passages "
                    "from your authorized Knowledge Base. Please check the relevant source PDF directly "
                    "or rephrase your question so I can retrieve verifiable supporting text."
                )
            else:
                verification = verify_claims_against_evidence(
                    answer_text=draft,
                    retrieved_by_id=retrieved_by_id,
                    valid_cited_ids=valid_cited_ids,
                    structured_claims=raw_claims or None,
                )
                notes.extend(verification.notes)

                if verification.all_supported:
                    evidence_status = "grounded"
                    if verification.verified_chunk_ids:
                        verified_id_set = set(verification.verified_chunk_ids)
                        final_citations = [
                            c for c in verified_citations if c["chunkId"] in verified_id_set
                        ]
                else:
                    evidence_status = "insufficient_evidence"
                    verified_id_set = set(verification.verified_chunk_ids)
                    # Retain citations that genuinely supported other claims; for contradictions
                    # with no other supported claims, keep referenced chunks strictly as excerpts
                    # for human review without asserting the contradictory claim as fact.
                    if verified_id_set:
                        final_citations = [
                            c for c in verified_citations if c["chunkId"] in verified_id_set
                        ]
                    else:
                        final_citations = verified_citations

                    lines: list[str] = []
                    if verification.contradicted_claims:
                        lines.append(
                            "Insufficient or contradictory evidence detected: the drafted answer "
                            "contained statement(s) that conflicted with the cited document passage(s), "
                            "so I cannot present them as verified policy facts."
                        )
                        for item in verification.contradicted_claims[:3]:
                            lines.append(f"- Flagged claim: \"{item.claim}\" ({item.reason})")
                    elif verification.unsupported_numeric_claims:
                        lines.append(
                            "Insufficient evidence to verify one or more numerical or threshold claims "
                            "against the cited document passage(s). I cannot present unverified figures "
                            "as confirmed policy facts."
                        )
                        for item in verification.unsupported_numeric_claims[:3]:
                            lines.append(f"- Unverified claim: \"{item.claim}\" ({item.reason})")
                    else:
                        lines.append(
                            "Insufficient evidence to verify one or more factual claims against the "
                            "cited document passage(s). Please inspect the retrieved excerpts directly."
                        )
                        for item in verification.unverified_claims[:3]:
                            lines.append(f"- Unverified claim: \"{item.claim}\" ({item.reason})")

                    if verification.supported_claims:
                        lines.append("\nVerified portion(s) supported by the cited passages:")
                        for item in verification.supported_claims[:3]:
                            refs = ", ".join(item.cited_chunk_ids)
                            lines.append(f"- {item.claim} [{refs}]")

                    final_text = "\n".join(lines)
        elif intent in {"loan_risk_explanation", "loan_assessment_lookup"}:
            evidence_status = "assessment_backed" if has_assessment else "insufficient_evidence"
            # In dual-routing responses with explicit policy claims, still verify those policy claims
            # without disturbing pure read-only risk assessment explanations.
            policy_claims = [c for c in raw_claims if c.get("chunkIds")]
            if retrieved_by_id and policy_claims:
                verification = verify_claims_against_evidence(
                    answer_text=draft,
                    retrieved_by_id=retrieved_by_id,
                    valid_cited_ids=valid_cited_ids,
                    structured_claims=policy_claims,
                )
                if not verification.all_supported:
                    notes.extend(verification.notes)
                    warning = (
                        "Note: one or more policy claims could not be verified against the cited "
                        "document passage(s); verify policy thresholds directly in the Knowledge Base."
                    )
                    final_text = f"{warning}\n\n{draft}"
        else:
            evidence_status = "general_explanation"

        scrubbed_answer, leaked_secret = scrub_secret_patterns(
            final_text,
            extra_secrets=(settings.gemini_api_key, settings.internal_service_secret),
        )
        if leaked_secret:
            notes.append("redacted_secret_pattern")

        scrubbed_answer, leaked_prompt = scrub_system_prompt_leak(scrubbed_answer)
        if leaked_prompt:
            notes.append("redacted_system_prompt")

        if (
            tool_results.get("flagged_injection_chunks")
            or tool_results.get("flagged_metadata_injections")
            or tool_results.get("flagged_history_context")
            or tool_results.get("flagged_history_intent")
        ):
            notes.append("neutralized_untrusted_injection")

        validation_status = ";".join(notes) if notes else "validated"

        return {
            "final_answer": scrubbed_answer,
            "citations": final_citations,
            "evidence_status": evidence_status,
            "validation_status": validation_status[:160],
        }

    # ------------------------------------------------------------------
    # Node H: Finalize Structured Response
    # ------------------------------------------------------------------
    def finalize_response(state: AssistantState) -> dict[str, Any]:
        answer = state.get("final_answer") or state.get("draft_answer") or "Unable to generate a response."
        return {
            "final_answer": answer,
            "citations": state.get("citations") or [],
            "evidence_status": state.get("evidence_status") or "general_explanation",
            "validation_status": state.get("validation_status") or "validated",
        }

    # ------------------------------------------------------------------
    # Conditional Edge Routers
    # ------------------------------------------------------------------
    def route_after_validation(state: AssistantState) -> str:
        if state.get("error_state"):
            return "finalize_response"
        return "intent_classification"

    def route_after_intent(state: AssistantState) -> str:
        if state.get("error_state") or state.get("intent") == "unsupported_request":
            return "finalize_response"
        if state.get("needs_policy_evidence"):
            return "retrieve_documents"
        if state.get("needs_risk_assessment"):
            return "fetch_risk_assessment"
        return "assemble_context"

    def route_after_retrieval(state: AssistantState) -> str:
        if state.get("needs_risk_assessment"):
            return "fetch_risk_assessment"
        return "assemble_context"

    # ------------------------------------------------------------------
    # Build Explicit StateGraph
    # ------------------------------------------------------------------
    builder = StateGraph(AssistantState)
    builder.add_node("input_validation", input_validation)
    builder.add_node("intent_classification", intent_classification)
    builder.add_node("retrieve_documents", retrieve_documents)
    builder.add_node("fetch_risk_assessment", fetch_risk_assessment)
    builder.add_node("assemble_context", assemble_context)
    builder.add_node("generate_answer", generate_answer)
    builder.add_node("validate_answer", validate_answer)
    builder.add_node("finalize_response", finalize_response)

    builder.add_edge(START, "input_validation")
    builder.add_conditional_edges("input_validation", route_after_validation)
    builder.add_conditional_edges("intent_classification", route_after_intent)
    builder.add_conditional_edges("retrieve_documents", route_after_retrieval)
    builder.add_edge("fetch_risk_assessment", "assemble_context")
    builder.add_edge("assemble_context", "generate_answer")
    builder.add_edge("generate_answer", "validate_answer")
    builder.add_edge("validate_answer", "finalize_response")
    builder.add_edge("finalize_response", END)

    return builder.compile()
