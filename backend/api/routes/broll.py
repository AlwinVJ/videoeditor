from fastapi import APIRouter, HTTPException, status
from schemas.broll import (
    BrollComposeRequest,
    BrollJobStatusResponse,
    KeywordsRequest,
    KeywordsResponse,
    ManualStockRequest,
    StockSearchResponse,
    SuggestedStockRequest,
    TranscribeRequest,
)

router = APIRouter(prefix="/broll", tags=["B-roll"])


@router.post(
    "/transcribe",
    response_model=BrollJobStatusResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Start asynchronous audio transcription for a stored video",
)
def start_transcription(_payload: TranscribeRequest) -> BrollJobStatusResponse:
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail="Transcription service not yet initialized.",
    )


@router.post(
    "/keywords",
    response_model=KeywordsResponse,
    summary="Generate visual search keywords from transcript segments",
)
def generate_keywords(_payload: KeywordsRequest) -> KeywordsResponse:
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail="B-roll keyword service not yet initialized.",
    )


@router.post(
    "/stock/suggested",
    response_model=StockSearchResponse,
    summary="Search stock footage from Pixabay using AI-generated keywords",
)
def search_suggested_stock(_payload: SuggestedStockRequest) -> StockSearchResponse:
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail="B-roll stock service not yet initialized.",
    )


@router.post(
    "/stock/manual",
    response_model=StockSearchResponse,
    summary="Search stock footage from Pixabay using manual query terms",
)
def search_manual_stock(_payload: ManualStockRequest) -> StockSearchResponse:
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail="B-roll manual stock service not yet initialized.",
    )


@router.post(
    "/compose",
    response_model=BrollJobStatusResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Start asynchronous B-roll video composition job",
)
def start_broll_compose(_payload: BrollComposeRequest) -> BrollJobStatusResponse:
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail="B-roll composition service not yet initialized.",
    )


@router.get(
    "/{job_id}",
    response_model=BrollJobStatusResponse,
    summary="Retrieve B-roll transcription or composition job status",
)
def get_broll_job_status(_job_id: str) -> BrollJobStatusResponse:
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail="B-roll job service not yet initialized.",
    )
