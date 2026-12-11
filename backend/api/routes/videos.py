from fastapi import APIRouter, HTTPException, status
from schemas.videos import DeleteVideoResponse, DownloadUrlResponse, VideoDetailResponse

router = APIRouter(prefix="/videos", tags=["Videos"])


@router.get(
    "/{video_id}",
    response_model=VideoDetailResponse,
    summary="Retrieve stored video metadata and short-lived preview URL",
)
def get_video(_video_id: str) -> VideoDetailResponse:
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail="Video service not yet initialized.",
    )


@router.get(
    "/{video_id}/download",
    response_model=DownloadUrlResponse,
    summary="Generate short-lived presigned download URL for a stored video",
)
def get_video_download_url(_video_id: str) -> DownloadUrlResponse:
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail="Video service not yet initialized.",
    )


@router.delete(
    "/{video_id}",
    response_model=DeleteVideoResponse,
    summary="Delete a stored video object from cloud storage",
)
def delete_video(_video_id: str) -> DeleteVideoResponse:
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail="Video service not yet initialized.",
    )
