from fastapi import APIRouter, Depends, HTTPException, status

from api.dependencies import get_storage_service, get_video_service
from schemas.uploads import (
    CompleteUploadRequest,
    CompleteUploadResponse,
    MultipartAbortRequest,
    MultipartAbortResponse,
    MultipartCompleteRequest,
    MultipartInitRequest,
    MultipartInitResponse,
    MultipartPresignPartRequest,
    MultipartPresignPartResponse,
    PresignUploadRequest,
    PresignUploadResponse,
    VideoMetadataSummary,
)
from services.processing_service import WorkspaceDeletionConflictError
from services.storage_service import (
    B2StorageService,
    StorageConfigurationError,
    StorageNotFoundError,
    StorageValidationError,
)
from services.video_service import VideoRecord, VideoService

router = APIRouter(prefix="/uploads", tags=["Uploads"])


def _build_complete_response(
    record: VideoRecord,
    asset_kind: str,
    storage: B2StorageService,
) -> CompleteUploadResponse:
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
        asset_kind=asset_kind,
        status="uploaded",
        filename=record.filename,
        size_bytes=record.size_bytes,
        content_type=record.content_type,
        preview_url=preview_url,
        metadata=VideoMetadataSummary(**record.metadata) if record.metadata else None,
    )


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
    except WorkspaceDeletionConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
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
        return _build_complete_response(record, payload.asset_kind, storage)
    except WorkspaceDeletionConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except StorageValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except StorageNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except StorageConfigurationError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc


@router.post(
    "/multipart/init",
    response_model=MultipartInitResponse,
    summary="Initialize a Backblaze B2 S3-compatible multipart upload session",
)
def init_multipart_upload(
    payload: MultipartInitRequest,
    video_service: VideoService = Depends(get_video_service),
) -> MultipartInitResponse:
    try:
        res = video_service.init_multipart_upload(
            filename=payload.filename,
            content_type=payload.content_type,
            size_bytes=payload.size_bytes,
            asset_kind=payload.asset_kind,
            requested_part_size_bytes=payload.part_size_bytes,
        )
        return MultipartInitResponse(**res)
    except WorkspaceDeletionConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except StorageValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except StorageConfigurationError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc


@router.post(
    "/multipart/presign-part",
    response_model=MultipartPresignPartResponse,
    summary="Generate a presigned upload_part URL for a single multipart chunk",
)
def presign_multipart_part(
    payload: MultipartPresignPartRequest,
    video_service: VideoService = Depends(get_video_service),
) -> MultipartPresignPartResponse:
    try:
        res = video_service.presign_multipart_part(
            object_key=payload.object_key,
            b2_upload_id=payload.b2_upload_id,
            part_number=payload.part_number,
        )
        return MultipartPresignPartResponse(**res)
    except StorageValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except StorageConfigurationError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc


@router.post(
    "/multipart/complete",
    response_model=CompleteUploadResponse,
    summary="Complete a Backblaze B2 multipart upload and validate the assembled object",
)
def complete_multipart_upload(
    payload: MultipartCompleteRequest,
    video_service: VideoService = Depends(get_video_service),
    storage: B2StorageService = Depends(get_storage_service),
) -> CompleteUploadResponse:
    try:
        record = video_service.complete_multipart_upload(
            video_id=payload.video_id,
            object_key=payload.object_key,
            b2_upload_id=payload.b2_upload_id,
            filename=payload.filename,
            content_type=payload.content_type,
            size_bytes=payload.size_bytes,
            asset_kind=payload.asset_kind,
            parts=[p.model_dump() for p in payload.parts],
        )
        return _build_complete_response(record, payload.asset_kind, storage)
    except StorageValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except StorageNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except StorageConfigurationError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc


@router.post(
    "/multipart/abort",
    response_model=MultipartAbortResponse,
    summary="Abort an incomplete or cancelled multipart upload in Backblaze B2",
)
def abort_multipart_upload(
    payload: MultipartAbortRequest,
    video_service: VideoService = Depends(get_video_service),
) -> MultipartAbortResponse:
    try:
        aborted = video_service.abort_multipart_upload(
            object_key=payload.object_key,
            b2_upload_id=payload.b2_upload_id,
        )
        return MultipartAbortResponse(
            aborted=aborted,
            object_key=payload.object_key,
            b2_upload_id=payload.b2_upload_id,
        )
    except StorageValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except StorageConfigurationError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
