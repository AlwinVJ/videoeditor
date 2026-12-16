from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import JSONResponse

from api.dependencies import get_processing_service
from api.routes import health as health_routes
from schemas.videos import WorkspaceResetResponse
from services.processing_service import (
    ProcessingService,
    WorkspaceDeletionConflictError,
    WorkspaceResetPartialError,
)
from services.storage_service import StorageConfigurationError, StorageValidationError

router = APIRouter(prefix="/workspace", tags=["Workspace"])


@router.post(
    "/reset",
    response_model=WorkspaceResetResponse,
    summary="Permanently delete all application-managed cloud objects, jobs, and temp files",
)
def reset_workspace(
    processing_service: ProcessingService = Depends(get_processing_service),
) -> WorkspaceResetResponse:
    try:
        res = processing_service.reset_workspace()
        health_routes._B2_PROBE_CACHE.clear()
        return WorkspaceResetResponse(**res)
    except WorkspaceDeletionConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except StorageValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except WorkspaceResetPartialError as exc:
        code = status.HTTP_403_FORBIDDEN if exc.permission_denied else status.HTTP_502_BAD_GATEWAY
        return JSONResponse(
            status_code=code,
            content={
                "detail": str(exc),
                "reset": False,
                "deleted_keys": exc.deleted_keys,
                "deleted_count": len(exc.deleted_keys),
                "failed_keys": exc.failed_keys,
                "aborted_multipart_count": exc.aborted_multipart_count,
                "message": "Workspace reset was incomplete. Retry reset to clean remaining items.",
            },
        )
    except StorageConfigurationError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
