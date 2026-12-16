from contextlib import asynccontextmanager
import sys
from pathlib import Path
import uuid

from fastapi import FastAPI, HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

# Ensure backend directory is importable regardless of launch working directory
BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from api.dependencies import get_processing_service
from api.routes import broll, config, health, processing, uploads, videos, workspace
from config.logging_config import setup_logging
from config.settings import get_settings
from core.utils import clear_temp_directory


settings = get_settings()
logger = setup_logging(settings.LOG_LEVEL)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    warnings = settings.validate_startup_config()
    for warning in warnings:
        logger.warning("Configuration warning: %s", warning)
    logger.info(
        "Starting %s (env=%s, max_concurrent_jobs=%s, max_upload_mb=%s)",
        settings.APP_NAME,
        settings.APP_ENV,
        settings.MAX_CONCURRENT_JOBS,
        settings.MAX_UPLOAD_SIZE_MB,
    )
    yield
    # Gracefully stop background worker pool & clean ephemeral temp workspace on shutdown
    try:
        get_processing_service().shutdown(wait=False)
    except Exception as exc:
        logger.warning("Failed shutting down processing service cleanly: %s", exc)
    clear_temp_directory(settings.TEMP_DIR)
    logger.info("Shutdown complete; temporary workspace cleaned.")


def create_app() -> FastAPI:
    app = FastAPI(
        title="AIdeo API",
        description="Backend API for AIdeo – AI-Powered Video Editing & B-roll Application",
        version="2.0.0",
        docs_url="/docs",
        redoc_url="/redoc",
        openapi_url="/openapi.json",
        lifespan=lifespan,
    )

    # Configure strict CORS origins from FRONTEND_ORIGIN (including Range/HEAD for media streaming)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS"],
        allow_headers=[
            "Authorization",
            "Content-Type",
            "X-Requested-With",
            "Range",
            "If-Range",
        ],
        expose_headers=[
            "Accept-Ranges",
            "Content-Range",
            "Content-Length",
            "Content-Disposition",
            "Content-Type",
            "ETag",
        ],
    )

    @app.exception_handler(HTTPException)
    async def http_exception_handler(_request: Request, exc: HTTPException) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "detail": str(exc.detail),
                "code": f"http_{exc.status_code}",
            },
        )

    @app.exception_handler(RequestValidationError)
    async def validation_exception_handler(_request: Request, exc: RequestValidationError) -> JSONResponse:
        errors = exc.errors()
        summary = "; ".join(
            f"{'.'.join(str(loc) for loc in e.get('loc', []))}: {e.get('msg', 'Invalid input')}"
            for e in errors[:5]
        )
        return JSONResponse(
            status_code=getattr(status, "HTTP_422_UNPROCESSABLE_CONTENT", 422),
            content={
                "detail": summary or "Validation failed.",
                "code": "validation_error",
            },
        )

    @app.exception_handler(ValueError)
    async def value_error_handler(_request: Request, exc: ValueError) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={
                "detail": str(exc),
                "code": "bad_request",
            },
        )

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(_request: Request, exc: Exception) -> JSONResponse:
        trace_id = uuid.uuid4().hex[:10]
        logger.exception("Unhandled error [%s]: %s", trace_id, exc)
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={
                "detail": "An unexpected internal server error occurred.",
                "code": "internal_error",
                "request_id": trace_id,
            },
        )

    # Register REST API routes
    app.include_router(health.router, prefix="/api")
    app.include_router(config.router, prefix="/api")
    app.include_router(uploads.router, prefix="/api")
    app.include_router(processing.router, prefix="/api")
    app.include_router(videos.router, prefix="/api")
    app.include_router(broll.router, prefix="/api")
    app.include_router(workspace.router, prefix="/api")

    @app.get("/", include_in_schema=False)
    def root():
        return {"service": settings.APP_NAME, "docs": "/docs", "health": "/api/health"}

    return app


app = create_app()
