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
            created_at=job.created_at,
            updated_at=job.updated_at,
        )
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except (ActiveProcessingJobError, WorkspaceDeletionConflictError) as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except StorageValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except StorageConfigurationError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc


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
            created_at=job.created_at,
            updated_at=job.updated_at,
        )
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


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
            created_at=job.created_at,
            updated_at=job.updated_at,
        )
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
