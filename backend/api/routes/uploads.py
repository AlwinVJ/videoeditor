from fastapi import APIRouter, HTTPException, status
from schemas.uploads import (
    CompleteUploadRequest,
    CompleteUploadResponse,
    PresignUploadRequest,
    PresignUploadResponse,
)

router = APIRouter(prefix="/uploads", tags=["Uploads"])


@router.post(
    "/presign",
    response_model=PresignUploadResponse,
    summary="Generate a short-lived Backblaze B2 presigned PUT URL",
)
def presign_upload(_payload: PresignUploadRequest) -> PresignUploadResponse:
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail="Upload service not yet initialized.",
    )


@router.post(
    "/complete",
    response_model=CompleteUploadResponse,
    summary="Confirm an uploaded object in Backblaze B2",
)
def complete_upload(_payload: CompleteUploadRequest) -> CompleteUploadResponse:
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail="Upload service not yet initialized.",
    )
