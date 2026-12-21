from datetime import datetime, timezone
import json
import time
import uuid
from fastapi import FastAPI, Header, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import get_settings
from app.graph.llm import GeminiClient
from app.graph.workflow import build_assistant_graph
from app.schemas.assistant import (
    AssistantChatRequest,
    AssistantChatResponse,
    AssistantHealthResponse,
    Citation,
    RiskContextSummary,
)
from app.security.guards import verify_internal_service_token
from app.tools.backend_tools import ExpressToolClient


def _extract_risk_summary(assessment: dict | None) -> RiskContextSummary | None:
    if not assessment:
        return None
    exp = assessment.get("explanation") or {}
    return RiskContextSummary(
        applicationId=str(assessment["applicationId"]),
        assessmentId=str(assessment["id"]),
        assessmentNumber=int(assessment["assessmentNumber"]),
        modelName=str(assessment["modelName"]),
        modelVersion=str(assessment["modelVersion"]),
        defaultProbability=float(assessment["defaultProbability"]),
        decisionThreshold=float(assessment["decisionThreshold"]),
        riskLabel=assessment["riskLabel"],
        baseValue=float(exp.get("baseValue", 0.0)),
        uncalibratedMargin=float(exp.get("uncalibratedMargin", 0.0)),
        uncalibratedProbability=float(exp.get("uncalibratedProbability", 0.0)),
        calibrationApplied=bool(exp.get("calibrationApplied", False)),
        assessedAt=str(assessment.get("assessedAt", "")),
    )


def create_app(
    *,
    llm_client: GeminiClient | None = None,
    tool_client: ExpressToolClient | None = None,
) -> FastAPI:
    settings = get_settings()

    application = FastAPI(
        title="FinRisk AI — LangGraph Assistant Service",
        description=(
            "Stateless LangGraph + Gemini 2.5 Flash orchestration microservice for grounded "
            "financial policy Q&A and persisted risk assessment explanations."
        ),
        version=settings.assistant_service_version,
    )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type", "X-Internal-Service-Token", "X-Request-ID"],
        expose_headers=["X-Request-ID"],
    )

    @application.middleware("http")
    async def request_id_and_json_logging(request: Request, call_next):
        request_id = request.headers.get("x-request-id") or str(uuid.uuid4())
        started = time.perf_counter()
        response = await call_next(request)
        duration_ms = round((time.perf_counter() - started) * 1000, 2)
        response.headers["X-Request-ID"] = request_id
        print(
            json.dumps(
                {
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                    "level": "info",
                    "service": "finrisk-assistant-service",
                    "requestId": request_id,
                    "method": request.method,
                    "path": request.url.path,
                    "statusCode": response.status_code,
                    "durationMs": duration_ms,
                }
            ),
            flush=True,
        )
        return response

    effective_llm = llm_client or GeminiClient(settings)
    effective_tools = tool_client or ExpressToolClient(
        backend_api_url=settings.backend_api_url,
        internal_secret=settings.internal_service_secret,
        timeout_ms=settings.backend_tool_timeout_ms,
    )
    compiled_graph = build_assistant_graph(
        settings=settings,
        llm_client=effective_llm,
        tool_client=effective_tools,
    )

    application.state.graph = compiled_graph

    @application.get("/health", response_model=AssistantHealthResponse, tags=["Health"])
    def health() -> AssistantHealthResponse:
        return AssistantHealthResponse(
            status="ok",
            service=settings.assistant_service_name,
            version=settings.assistant_service_version,
            environment=settings.app_env,
            geminiConfigured=settings.gemini_configured,
            generationModel=settings.gemini_generation_model,
            internalAuthConfigured=settings.internal_secret_configured,
            timestamp=datetime.now(timezone.utc),
        )

    @application.post("/chat", response_model=AssistantChatResponse, tags=["Assistant"])
    def chat(
        payload: AssistantChatRequest,
        x_internal_service_token: str | None = Header(default=None),
    ) -> AssistantChatResponse:
        if not settings.internal_secret_configured:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={"message": "INTERNAL_SERVICE_SECRET is not configured on assistant-service."},
            )

        if not verify_internal_service_token(
            x_internal_service_token, settings.internal_service_secret
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={"message": "Invalid internal service token."},
            )

        initial_state = {
            "conversation_id": payload.conversationId,
            "user_id": payload.userId,
            "user_role": payload.userRole,
            "user_query": payload.query,
            "conversation_history": [m.model_dump() for m in payload.conversationHistory],
            "application_id_hint": payload.applicationIdHint,
            "document_id_filter": payload.documentIdFilter,
        }

        result = compiled_graph.invoke(
            initial_state,
            config={"recursion_limit": settings.assistant_recursion_limit},
        )

        citations = [Citation(**c) for c in (result.get("citations") or [])]

        return AssistantChatResponse(
            answer=result.get("final_answer", ""),
            citations=citations,
            intent=result.get("intent", "unsupported_request"),
            conversationId=payload.conversationId,
            usedRetrieval=bool(result.get("used_retrieval", False)),
            usedRiskTools=bool(result.get("used_risk_tools", False)),
            evidenceStatus=result.get("evidence_status", "insufficient_evidence"),
            validationStatus=result.get("validation_status", "validated"),
            suggestedFollowUps=list(result.get("suggested_follow_ups") or [])[:3],
            riskContextSummary=_extract_risk_summary(result.get("risk_assessment_context")),
            model=settings.gemini_generation_model,
            generatedAt=datetime.now(timezone.utc),
        )

    return application


app = create_app()
