from fastapi import APIRouter, Depends

from api.dependencies import get_app_settings
from api.routes.health import build_resource_limits
from config.settings import Settings
from schemas.common import LimitsConfigResponse
from schemas.uploads import ALLOWED_IMAGE_EXTENSIONS, ALLOWED_VIDEO_EXTENSIONS

router = APIRouter(prefix="/config", tags=["Config"])


@router.get(
    "/limits",
    response_model=LimitsConfigResponse,
    summary="Return authoritative backend upload and processing limits",
)
def get_processing_limits(
    settings: Settings = Depends(get_app_settings),
) -> LimitsConfigResponse:
    base = build_resource_limits(settings)
    return LimitsConfigResponse(
        **base.model_dump(),
        allowed_video_extensions=sorted(ALLOWED_VIDEO_EXTENSIONS),
        allowed_image_extensions=sorted(ALLOWED_IMAGE_EXTENSIONS),
    )
