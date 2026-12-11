from fastapi import APIRouter, HTTPException, status
from schemas.processing import JobStatusResponse, StartProcessingRequest

router = APIRouter(prefix="/processing", tags=["Processing"])


@router.post(
    "/start",
    response_model=JobStatusResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Start asynchronous video background processing",
)
def start_processing(_payload: StartProcessingRequest) -> JobStatusResponse:
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail="Processing service not yet initialized.",
    )


@router.get(
    "/{job_id}",
    response_model=JobStatusResponse,
    summary="Retrieve processing job status and progress",
)
def get_processing_status(_job_id: str) -> JobStatusResponse:
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail="Processing service not yet initialized.",
    )
