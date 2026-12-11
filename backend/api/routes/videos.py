from fastapi import APIRouter, Depends, HTTPException, status

from api.dependencies import get_video_service
from schemas.videos import DeleteVideoResponse, DownloadUrlResponse, VideoDetailResponse
from services.storage_service import StorageConfigurationError
from services.video_service import VideoService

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
    summary="Delete a stored video object from cloud storage",
)
def delete_video(
    video_id: str,
    video_service: VideoService = Depends(get_video_service),
) -> DeleteVideoResponse:
    try:
        video_service.delete_video(video_id)
        return DeleteVideoResponse(
            video_id=video_id,
            deleted=True,
            message="Video object deleted from cloud storage.",
        )
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except StorageConfigurationError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
