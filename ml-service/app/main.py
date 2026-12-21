from contextlib import asynccontextmanager
import json
import time
import uuid
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from app.api.health import router as health_router
from app.api.predict import router as predict_router
from app.api.explainability import router as explainability_router
from app.core.config import get_settings
from app.core.model_loader import model_registry


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings = get_settings()
    loaded = model_registry.load_from_dir(settings.active_model_dir)
    if loaded:
        bundle = model_registry.bundle
        print(
            f"[{settings.ml_service_name}] Loaded model {bundle.model_name} ({bundle.model_version}) "
            f"from {settings.active_model_dir}"
        )
    else:
        print(f"[{settings.ml_service_name}] Model not loaded: {model_registry.last_error}")
    yield


def create_app() -> FastAPI:
    """Create and configure the FinRisk AI FastAPI application."""
    settings = get_settings()

    application = FastAPI(
        title="FinRisk AI — ML Service",
        description=(
            "Credit risk modeling, preprocessing, SHAP explainability, and inference microservice "
            "backed by LendingClub-trained pipelines."
        ),
        version=settings.ml_service_version,
        lifespan=lifespan,
    )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization", "X-Request-ID"],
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
                    "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                    "level": "info",
                    "service": "finrisk-ml-service",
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

    application.include_router(health_router)
    application.include_router(predict_router)
    application.include_router(explainability_router)

    return application


app = create_app()
