from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import JSONResponse

from api.dependencies import get_processing_service, get_video_service
from schemas.videos import DeleteVideoResponse, DownloadUrlResponse, VideoDetailResponse
from services.processing_service import ProcessingService, WorkspaceDeletionConflictError
from services.storage_service import StorageConfigurationError, StorageValidationError
from services.video_service import PartialDeletionError, VideoService

router = APIRouter(prefix="/videos", tags=["Videos"])


@router.get(
    "/{video_id}",
    response_model=VideoDetailResponse,
    summary="Retrieve stored video metadata and short-lived preview URL",
)
def get_video(
    video_id: str,
    video_service: VideoService = Depends(get_video_service),
) -> VideoDetailResponse:
    try:
        details = video_service.get_video_details(video_id)
        return VideoDetailResponse(**details)
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except StorageConfigurationError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc


@router.get(
    "/{video_id}/download",
    response_model=DownloadUrlResponse,
    summary="Generate short-lived presigned download URL for a stored video",
)
def get_video_download_url(
    video_id: str,
    video_service: VideoService = Depends(get_video_service),
) -> DownloadUrlResponse:
    try:
        res = video_service.get_download_url(video_id)
        return DownloadUrlResponse(**res)
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except StorageConfigurationError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc


@router.delete(
    "/{video_id}",
    response_model=DeleteVideoResponse,
    summary="Delete a stored video and its associated workspace objects from cloud storage",
)
def delete_video(
    video_id: str,
    background_video_id: Optional[str] = Query(
        default=None,
        description="Optional server-issued background image asset ID linked to this workspace",
    ),
    video_service: VideoService = Depends(get_video_service),
    processing_service: ProcessingService = Depends(get_processing_service),
) -> DeleteVideoResponse:
    try:
        res = video_service.delete_video_workspace(
            video_id,
            processing_service=processing_service,
            background_video_id=background_video_id,
        )
        return DeleteVideoResponse(**res)
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except WorkspaceDeletionConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except StorageValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except PartialDeletionError as exc:
        code = status.HTTP_403_FORBIDDEN if exc.permission_denied else status.HTTP_502_BAD_GATEWAY
        return JSONResponse(
            status_code=code,
            content={
                "detail": str(exc),
                "video_id": exc.video_id,
                "deleted": False,
                "deleted_keys": exc.deleted_keys,
                "failed_keys": exc.failed_keys,
            },
        )
    except StorageConfigurationError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
