from fastapi import APIRouter, Depends, HTTPException, status

from api.dependencies import get_storage_service, get_video_service
from schemas.uploads import (
    CompleteUploadRequest,
    CompleteUploadResponse,
    PresignUploadRequest,
    PresignUploadResponse,
    VideoMetadataSummary,
)
from services.storage_service import (
    B2StorageService,
    StorageConfigurationError,
    StorageNotFoundError,
    StorageValidationError,
)
from services.video_service import VideoService

router = APIRouter(prefix="/uploads", tags=["Uploads"])


@router.post(
    "/presign",
    response_model=PresignUploadResponse,
    summary="Generate a short-lived Backblaze B2 presigned PUT URL",
)
def presign_upload(
    payload: PresignUploadRequest,
    video_service: VideoService = Depends(get_video_service),
) -> PresignUploadResponse:
    try:
        res = video_service.create_presigned_upload(
            filename=payload.filename,
            content_type=payload.content_type,
            size_bytes=payload.size_bytes,
            asset_kind=payload.asset_kind,
        )
        return PresignUploadResponse(**res)
    except StorageValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except StorageConfigurationError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc


@router.post(
    "/complete",
    response_model=CompleteUploadResponse,
    summary="Confirm an uploaded object in Backblaze B2",
)
def complete_upload(
    payload: CompleteUploadRequest,
    video_service: VideoService = Depends(get_video_service),
    storage: B2StorageService = Depends(get_storage_service),
) -> CompleteUploadResponse:
    try:
        record = video_service.confirm_upload(
            video_id=payload.video_id,
            object_key=payload.object_key,
            filename=payload.filename,
            content_type=payload.content_type,
            size_bytes=payload.size_bytes,
            asset_kind=payload.asset_kind,
        )
        preview_url = None
        if record.asset_kind == "video":
            preview_url = storage.generate_presigned_download_url(
                record.object_key,
                content_type=record.content_type or "video/mp4",
                as_attachment=False,
            )
        return CompleteUploadResponse(
            video_id=record.video_id,
            object_key=record.object_key,
            asset_kind=payload.asset_kind,
            status="uploaded",
            filename=record.filename,
            size_bytes=record.size_bytes,
            content_type=record.content_type,
            preview_url=preview_url,
            metadata=VideoMetadataSummary(**record.metadata) if record.metadata else None,
        )
    except StorageValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except StorageNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except StorageConfigurationError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
