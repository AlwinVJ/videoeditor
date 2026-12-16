from fastapi import APIRouter, Depends, HTTPException, status

from api.dependencies import get_processing_service
from schemas.processing import JobStatusResponse, StartProcessingRequest
from services.processing_service import (
    ActiveProcessingJobError,
    ProcessingService,
    WorkspaceDeletionConflictError,
)
from services.storage_service import StorageConfigurationError, StorageValidationError

router = APIRouter(prefix="/processing", tags=["Processing"])


def _serialize_job_status(job) -> JobStatusResponse:
    return JobStatusResponse(
        job_id=job.job_id,
        job_type=job.job_type,
        status=job.status,
        stage=job.stage,
        progress=job.progress,
        message=job.message,
        video_id=job.video_id,
        output_video_id=job.output_video_id,
        error=job.error,
        upload_retryable=job.upload_retryable,
        effect=job.effect_applied,
        blur_level=job.blur_level,
        blur_strength=job.blur_strength,
        background_image_key=job.background_image_key,
        interrupted=bool(getattr(job, "interrupted", False)),
        can_retry_from_source=bool(getattr(job, "can_retry_from_source", False)),
        rendering_completed=bool(getattr(job, "rendering_completed", False)),
        output_persisted=bool(getattr(job, "output_persisted", False)),
        preview_available=bool(getattr(job, "preview_available", False)),
        download_available=bool(getattr(job, "download_available", False)),
        delivery_error=getattr(job, "delivery_error", None),
        created_at=job.created_at,
        updated_at=job.updated_at,
    )


@router.post(
    "/start",
    response_model=JobStatusResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Start asynchronous video background processing",
)
def start_processing(
    payload: StartProcessingRequest,
    processing_service: ProcessingService = Depends(get_processing_service),
) -> JobStatusResponse:
    try:
        job = processing_service.start_video_effect_job(
            video_id=payload.video_id,
            effect=payload.effect,
            blur_level=payload.blur_level,
            blur_strength=payload.blur_strength,
            background_image_key=payload.background_image_key,
        )
        return _serialize_job_status(job)
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except (ActiveProcessingJobError, WorkspaceDeletionConflictError) as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except StorageValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except StorageConfigurationError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc


@router.get(
    "/video/{video_id}/latest",
    response_model=JobStatusResponse,
    summary="Retrieve the latest processing job associated with an uploaded video",
)
def get_latest_video_job(
    video_id: str,
    processing_service: ProcessingService = Depends(get_processing_service),
) -> JobStatusResponse:
    job = processing_service.get_latest_job_for_video(video_id)
    if job is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"No processing job found for video '{video_id}'.",
        )
    return _serialize_job_status(job)


@router.get(
    "/{job_id}",
    response_model=JobStatusResponse,
    summary="Retrieve processing job status and progress",
)
def get_processing_status(
    job_id: str,
    processing_service: ProcessingService = Depends(get_processing_service),
) -> JobStatusResponse:
    try:
        job = processing_service.get_job(job_id)
        return _serialize_job_status(job)
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post(
    "/{job_id}/retry",
    response_model=JobStatusResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Safely retry a failed or interrupted processing job from the original video",
)
def retry_processing_from_source(
    job_id: str,
    processing_service: ProcessingService = Depends(get_processing_service),
) -> JobStatusResponse:
    try:
        job = processing_service.retry_job_from_source(job_id)
        return _serialize_job_status(job)
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except (ActiveProcessingJobError, WorkspaceDeletionConflictError) as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except (StorageValidationError, ValueError) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except StorageConfigurationError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc


@router.post(
    "/{job_id}/retry-upload",
    response_model=JobStatusResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Retry uploading a retained processed output video to Backblaze B2",
)
def retry_processing_upload(
    job_id: str,
    processing_service: ProcessingService = Depends(get_processing_service),
) -> JobStatusResponse:
    try:
        job = processing_service.retry_upload_job(job_id)
        return _serialize_job_status(job)
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
