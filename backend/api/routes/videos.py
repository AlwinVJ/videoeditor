from typing import Dict, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response, status
from fastapi.responses import JSONResponse, StreamingResponse

from api.dependencies import get_processing_service, get_video_service
from schemas.videos import DeleteVideoResponse, DownloadUrlResponse, VideoDetailResponse
from services.processing_service import ProcessingService, WorkspaceDeletionConflictError
from services.storage_service import (
    StorageConfigurationError,
    StorageNotFoundError,
    StoragePermissionError,
    StorageRangeError,
    StorageUnavailableError,
    StorageValidationError,
)
from services.video_service import PartialDeletionError, VideoService

router = APIRouter(prefix="/videos", tags=["Videos"])


def _stream_stored_video(
    *,
    video_id: str,
    request_method: str,
    range_header: Optional[str],
    as_attachment: bool,
    video_service: VideoService,
    processing_service: Optional[ProcessingService] = None,
) -> Response:
    try:
        if processing_service is not None:
            processing_service.assert_video_ready_for_delivery(video_id)
        target = video_service.resolve_stream_target(video_id)
    except WorkspaceDeletionConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except (KeyError, StorageNotFoundError) as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except StoragePermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except (StorageConfigurationError, StorageUnavailableError) as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc

    rec = target["record"]
    total_size = int(target["size_bytes"])
    content_type = str(target["content_type"] or "video/mp4")
    etag = str(target.get("etag") or "")

    try:
        byte_range = video_service.parse_http_range_header(range_header, total_size)
    except StorageRangeError as exc:
        return Response(
            status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
            content=str(exc),
            headers={
                "Accept-Ranges": "bytes",
                "Content-Range": f"bytes */{total_size}",
                "Cache-Control": "no-store",
            },
        )

    headers: Dict[str, str] = {
        "Accept-Ranges": "bytes",
        "Content-Type": content_type,
        "Cache-Control": "no-store",
    }
    if etag:
        headers["ETag"] = f'"{etag}"'
    if as_attachment:
        import re as _re

        safe_name = _re.sub(r'["\\\r\n]', "_", rec.download_filename or rec.filename or "video.mp4")
        headers["Content-Disposition"] = f'attachment; filename="{safe_name}"'
    else:
        headers["Content-Disposition"] = "inline"

    if byte_range is not None:
        start, end = byte_range
        length = end - start + 1
        s3_range = f"bytes={start}-{end}"
        headers["Content-Range"] = f"bytes {start}-{end}/{total_size}"
        headers["Content-Length"] = str(length)
        status_code = status.HTTP_206_PARTIAL_CONTENT
    else:
        s3_range = None
        headers["Content-Length"] = str(total_size)
        status_code = status.HTTP_200_OK

    if request_method.upper() == "HEAD":
        return Response(status_code=status_code, headers=headers)

    try:
        s3_resp = video_service.storage.open_object_stream(rec.object_key, byte_range=s3_range)
    except StorageNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except StorageRangeError:
        return Response(
            status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
            headers={
                "Accept-Ranges": "bytes",
                "Content-Range": f"bytes */{total_size}",
                "Cache-Control": "no-store",
            },
        )
    except StoragePermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except (StorageConfigurationError, StorageUnavailableError) as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc

    body = s3_resp.get("Body")
    return StreamingResponse(
        video_service.storage.iter_object_chunks(body, chunk_size=65536),
        status_code=status_code,
        media_type=content_type,
        headers=headers,
    )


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
    except (KeyError, StorageNotFoundError) as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except StoragePermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except StorageConfigurationError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc


@router.api_route(
    "/{video_id}/stream",
    methods=["GET", "HEAD"],
    summary="Stream stored video directly with HTTP Range support for browser preview",
)
def stream_video(
    video_id: str,
    request: Request,
    range_header: Optional[str] = Header(default=None, alias="Range"),
    video_service: VideoService = Depends(get_video_service),
    processing_service: ProcessingService = Depends(get_processing_service),
) -> Response:
    return _stream_stored_video(
        video_id=video_id,
        request_method=request.method,
        range_header=range_header,
        as_attachment=False,
        video_service=video_service,
        processing_service=processing_service,
    )


@router.get(
    "/{video_id}/download",
    response_model=DownloadUrlResponse,
    summary="Generate short-lived presigned download URL for a stored video",
)
def get_video_download_url(
    video_id: str,
    video_service: VideoService = Depends(get_video_service),
    processing_service: ProcessingService = Depends(get_processing_service),
) -> DownloadUrlResponse:
    try:
        processing_service.assert_video_ready_for_delivery(video_id)
        res = video_service.get_download_url(video_id)
        return DownloadUrlResponse(**res)
    except WorkspaceDeletionConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except (KeyError, StorageNotFoundError) as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except StoragePermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except (StorageConfigurationError, StorageUnavailableError) as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc


@router.api_route(
    "/{video_id}/download/file",
    methods=["GET", "HEAD"],
    summary="Download stored video as a streaming attachment with HTTP Range resume support",
)
def download_video_file(
    video_id: str,
    request: Request,
    range_header: Optional[str] = Header(default=None, alias="Range"),
    video_service: VideoService = Depends(get_video_service),
    processing_service: ProcessingService = Depends(get_processing_service),
) -> Response:
    return _stream_stored_video(
        video_id=video_id,
        request_method=request.method,
        range_header=range_header,
        as_attachment=True,
        video_service=video_service,
        processing_service=processing_service,
    )


@router.delete(
    "/{video_id}",
    response_model=DeleteVideoResponse,
    summary="Delete a stored video and its associated workspace objects from cloud storage",
)
def delete_video(
    video_id: str,
    background_video_id: Optional[str] = Query(
        default=None,
        description="Optional server-issued background image asset ID linked to this workspace",
    ),
    video_service: VideoService = Depends(get_video_service),
    processing_service: ProcessingService = Depends(get_processing_service),
) -> DeleteVideoResponse:
    try:
        res = video_service.delete_video_workspace(
            video_id,
            processing_service=processing_service,
            background_video_id=background_video_id,
        )
        return DeleteVideoResponse(**res)
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except WorkspaceDeletionConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except StorageValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except PartialDeletionError as exc:
        code = status.HTTP_403_FORBIDDEN if exc.permission_denied else status.HTTP_502_BAD_GATEWAY
        return JSONResponse(
            status_code=code,
            content={
                "detail": str(exc),
                "video_id": exc.video_id,
                "deleted": False,
                "deleted_keys": exc.deleted_keys,
                "failed_keys": exc.failed_keys,
            },
        )
    except StorageConfigurationError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
