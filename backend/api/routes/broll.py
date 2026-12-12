from fastapi import APIRouter, Depends, HTTPException, status

from api.dependencies import get_broll_service, get_processing_service
from schemas.broll import (
    BrollComposeRequest,
    BrollJobStatusResponse,
    CalculatePlacementsRequest,
    CalculatePlacementsResponse,
    KeywordsRequest,
    KeywordsResponse,
    ManualStockRequest,
    StockSearchResponse,
    SuggestedStockRequest,
    TranscribeRequest,
    TranscriptSegment,
)
from services.processing_service import ProcessingService
from services.storage_service import StorageConfigurationError
from services.transcription_service import TranscriptionAndBrollService

router = APIRouter(prefix="/broll", tags=["B-roll"])


@router.post(
    "/transcribe",
    response_model=BrollJobStatusResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Start asynchronous audio transcription for a stored video",
)
def start_transcription(
    payload: TranscribeRequest,
    broll_service: TranscriptionAndBrollService = Depends(get_broll_service),
) -> BrollJobStatusResponse:
    try:
        job = broll_service.start_transcription_job(payload.video_id)
        return BrollJobStatusResponse(
            job_id=job.job_id,
            job_type=job.job_type,
            status=job.status,
            stage=job.stage,
            progress=job.progress,
            message=job.message,
            video_id=job.video_id,
            segments=None,
            output_video_id=job.output_video_id,
            error=job.error,
            upload_retryable=job.upload_retryable,
            created_at=job.created_at,
            updated_at=job.updated_at,
        )
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except StorageConfigurationError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc


@router.post(
    "/keywords",
    response_model=KeywordsResponse,
    summary="Generate visual search keywords from transcript segments",
)
def generate_keywords(
    payload: KeywordsRequest,
    broll_service: TranscriptionAndBrollService = Depends(get_broll_service),
) -> KeywordsResponse:
    try:
        transcript_dicts = [seg.model_dump() for seg in payload.transcript]
        keywords = broll_service.generate_keywords(transcript_dicts)
        return KeywordsResponse(keywords=keywords)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc)) from exc
    except ConnectionError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc


@router.post(
    "/stock/suggested",
    response_model=StockSearchResponse,
    summary="Search stock footage from Pixabay using AI-generated keywords",
)
def search_suggested_stock(
    payload: SuggestedStockRequest,
    broll_service: TranscriptionAndBrollService = Depends(get_broll_service),
) -> StockSearchResponse:
    try:
        transcript_dicts = [s.model_dump() for s in payload.transcript] if payload.transcript else None
        clips = broll_service.search_suggested_stock(
            keywords=payload.keywords,
            transcript=transcript_dicts,
            video_duration=payload.video_duration,
            max_results=payload.max_results,
        )
        return StockSearchResponse(clips=clips, total=len(clips))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc)) from exc
    except TimeoutError as exc:
        raise HTTPException(status_code=status.HTTP_504_GATEWAY_TIMEOUT, detail=str(exc)) from exc
    except ConnectionError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc


@router.post(
    "/stock/manual",
    response_model=StockSearchResponse,
    summary="Search stock footage from Pixabay using manual query terms",
)
def search_manual_stock(
    payload: ManualStockRequest,
    broll_service: TranscriptionAndBrollService = Depends(get_broll_service),
) -> StockSearchResponse:
    try:
        transcript_dicts = [s.model_dump() for s in payload.transcript] if payload.transcript else None
        clips = broll_service.search_manual_stock(
            query=payload.query,
            transcript=transcript_dicts,
            video_duration=payload.video_duration,
            per_page=payload.per_page,
        )
        return StockSearchResponse(clips=clips, total=len(clips))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc)) from exc
    except TimeoutError as exc:
        raise HTTPException(status_code=status.HTTP_504_GATEWAY_TIMEOUT, detail=str(exc)) from exc
    except ConnectionError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc


@router.post(
    "/placements/calculate",
    response_model=CalculatePlacementsResponse,
    summary="Compute non-overlapping timeline placements for selected B-roll clips",
)
def calculate_placements(
    payload: CalculatePlacementsRequest,
    broll_service: TranscriptionAndBrollService = Depends(get_broll_service),
) -> CalculatePlacementsResponse:
    transcript_dicts = [s.model_dump() for s in payload.transcript] if payload.transcript else None
    placements = broll_service.calculate_placements(
        clips=payload.clips,
        transcript=transcript_dicts,
        video_duration=payload.video_duration,
    )
    return CalculatePlacementsResponse(placements=placements)


@router.post(
    "/compose",
    response_model=BrollJobStatusResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Start asynchronous B-roll video composition job",
)
def start_broll_compose(
    payload: BrollComposeRequest,
    broll_service: TranscriptionAndBrollService = Depends(get_broll_service),
) -> BrollJobStatusResponse:
    try:
        placements_payload = [p.model_dump() for p in payload.placements]
        job = broll_service.start_broll_compose_job(
            video_id=payload.video_id,
            placements=placements_payload,
        )
        return BrollJobStatusResponse(
            job_id=job.job_id,
            job_type=job.job_type,
            status=job.status,
            stage=job.stage,
            progress=job.progress,
            message=job.message,
            video_id=job.video_id,
            segments=None,
            output_video_id=job.output_video_id,
            error=job.error,
            upload_retryable=job.upload_retryable,
            created_at=job.created_at,
            updated_at=job.updated_at,
        )
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except StorageConfigurationError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc


@router.get(
    "/{job_id}",
    response_model=BrollJobStatusResponse,
    summary="Retrieve B-roll transcription or composition job status",
)
def get_broll_job_status(
    job_id: str,
    processing_service: ProcessingService = Depends(get_processing_service),
) -> BrollJobStatusResponse:
    try:
        job = processing_service.get_job(job_id)
        segments = (
            [TranscriptSegment(**s) for s in job.segments]
            if job.segments is not None
            else None
        )
        return BrollJobStatusResponse(
            job_id=job.job_id,
            job_type=job.job_type,
            status=job.status,
            stage=job.stage,
            progress=job.progress,
            message=job.message,
            video_id=job.video_id,
            segments=segments,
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
    response_model=BrollJobStatusResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Retry uploading a retained B-roll output video to Backblaze B2",
)
def retry_broll_upload(
    job_id: str,
    processing_service: ProcessingService = Depends(get_processing_service),
) -> BrollJobStatusResponse:
    try:
        job = processing_service.retry_upload_job(job_id)
        segments = (
            [TranscriptSegment(**s) for s in job.segments]
            if job.segments is not None
            else None
        )
        return BrollJobStatusResponse(
            job_id=job.job_id,
            job_type=job.job_type,
            status=job.status,
            stage=job.stage,
            progress=job.progress,
            message=job.message,
            video_id=job.video_id,
            segments=segments,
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
