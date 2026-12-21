"""Pydantic v2 contracts for the FinRisk AI LangGraph Assistant API."""

from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, ConfigDict, Field

IntentType = Literal[
    "financial_policy_question",
    "document_question",
    "loan_risk_explanation",
    "loan_assessment_lookup",
    "general_financial_question",
    "unsupported_request",
]

EvidenceStatus = Literal[
    "grounded",
    "assessment_backed",
    "general_explanation",
    "insufficient_evidence",
    "blocked",
    "unsupported",
    "error",
]


class HistoryMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(..., min_length=1, max_length=4000)


class AssistantChatRequest(BaseModel):
    """Sent strictly by the authenticated Express backend (never directly by browsers)."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    conversationId: str = Field(..., min_length=1, max_length=80)
    userId: str = Field(..., min_length=1, max_length=80)
    userRole: Literal["analyst", "admin"]
    query: str = Field(..., min_length=1, max_length=4000)
    conversationHistory: list[HistoryMessage] = Field(default_factory=list, max_length=12)
    applicationIdHint: str | None = Field(default=None, max_length=64)
    documentIdFilter: str | None = Field(default=None, max_length=64)


class Citation(BaseModel):
    chunkId: str
    documentId: str
    documentTitle: str
    sourceFilename: str
    pageStart: int
    pageEnd: int
    sectionTitle: str = ""
    score: float | None = None
    excerpt: str = ""


class RiskContextSummary(BaseModel):
    applicationId: str
    assessmentId: str
    assessmentNumber: int
    modelName: str
    modelVersion: str
    defaultProbability: float
    decisionThreshold: float
    riskLabel: Literal["low_risk", "high_risk"]
    baseValue: float
    uncalibratedMargin: float
    uncalibratedProbability: float
    calibrationApplied: bool
    assessedAt: str


class IntentClassificationResult(BaseModel):
    """Structured output schema enforced on Gemini intent classification."""

    intent: IntentType
    searchQuery: str = Field(
        default="",
        description="Optimized search phrasing for document retrieval when relevant.",
    )
    applicationId: str | None = Field(
        default=None,
        description="Extracted loan application ID (e.g. FR-2026-000001) if explicitly mentioned.",
    )
    needsPolicyEvidence: bool = Field(
        default=False,
        description="True when answering the question requires checking uploaded policy documents.",
    )
    needsRiskAssessment: bool = Field(
        default=False,
        description="True when answering requires looking up a persisted loan risk assessment.",
    )


ClaimCategory = Literal[
    "eligibility",
    "rate_or_threshold",
    "policy_limit",
    "repayment_collateral",
    "regulatory",
    "general",
]


class ClaimCitation(BaseModel):
    """Maps an individual factual claim to the specific retrieved chunk IDs supporting it."""

    claim: str = Field(..., min_length=1, max_length=600)
    chunkIds: list[str] = Field(default_factory=list, max_length=8)
    category: ClaimCategory = "general"


class GeneratedAnswerDraft(BaseModel):
    """Structured output schema enforced on Gemini grounded answer synthesis."""

    answer: str
    citedChunkIds: list[str] = Field(default_factory=list)
    claims: list[ClaimCitation] = Field(default_factory=list, max_length=12)
    evidenceSufficient: bool = True
    suggestedFollowUps: list[str] = Field(default_factory=list, max_length=4)


class AssistantChatResponse(BaseModel):
    answer: str
    citations: list[Citation] = Field(default_factory=list)
    intent: IntentType
    conversationId: str
    usedRetrieval: bool
    usedRiskTools: bool
    evidenceStatus: EvidenceStatus
    validationStatus: str
    suggestedFollowUps: list[str] = Field(default_factory=list)
    riskContextSummary: RiskContextSummary | None = None
    model: str
    generatedAt: datetime


class AssistantHealthResponse(BaseModel):
    status: Literal["ok"] = "ok"
    service: str
    version: str
    environment: str
    geminiConfigured: bool
    generationModel: str
    internalAuthConfigured: bool
    timestamp: datetime
