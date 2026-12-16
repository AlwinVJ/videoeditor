from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field, field_validator
from schemas.processing import JobStatus

MediaTypeFilter = Literal["all", "video", "image"]
SegmentType = Literal["original_video", "stock_video", "stock_image", "intro_card", "thank_you_card"]
FitMode = Literal["cover", "contain"]
TransitionType = Literal["none", "fade"]


class TranscriptSegment(BaseModel):
    start: float = Field(..., ge=0.0)
    end: float = Field(..., ge=0.0)
    text: str


class TranscribeRequest(BaseModel):
    video_id: str = Field(..., min_length=4, max_length=128)


class KeywordsRequest(BaseModel):
    transcript: List[TranscriptSegment] = Field(..., min_length=1)


class KeywordsResponse(BaseModel):
    keywords: List[str] = Field(default_factory=list)


class TimelinePlacementPreview(BaseModel):
    segment_index: int
    start: float
    end: float
    duration: float
    text: str
    left_pct: float = 0.0
    width_pct: float = 0.0


class StockClipSchema(BaseModel):
    id: int | str
    media_type: Literal["video", "image"] = "video"
    tags: str = ""
    duration: float = 0.0
    duration_formatted: str = "00:00"
    width: int = 0
    height: int = 0
    resolution: str = "HD"
    orientation: Optional[str] = None
    thumbnail_url: str = ""
    preview_url: str = ""
    download_url: str = ""
    page_url: str = ""
    user: str = ""
    provider: str = "pixabay"
    attribution: Optional[str] = None
    keyword: str = ""
    source_type: str = "suggested"
    suggested_placement: Optional[TimelinePlacementPreview] = None


class SuggestedStockRequest(BaseModel):
    keywords: List[str] = Field(..., min_length=1)
    transcript: Optional[List[TranscriptSegment]] = None
    video_duration: float = Field(default=0.0, ge=0.0)
    max_results: int = Field(default=12, ge=1, le=24)
    media_type: MediaTypeFilter = Field(default="video")


class ManualStockRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=100)
    transcript: Optional[List[TranscriptSegment]] = None
    video_duration: float = Field(default=0.0, ge=0.0)
    per_page: int = Field(default=8, ge=3, le=24)
    page: int = Field(default=1, ge=1, le=50)
    media_type: MediaTypeFilter = Field(default="video")

    @field_validator("query")
    @classmethod
    def validate_query(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Search query cannot be empty.")
        return cleaned


class StockSearchResponse(BaseModel):
    clips: List[StockClipSchema] = Field(default_factory=list)
    total: int = 0


class BrollPlacementItem(BaseModel):
    clip: Dict[str, Any]
    start: float = Field(..., ge=0.0)
    end: float = Field(..., gt=0.0)


class BrollComposeRequest(BaseModel):
    video_id: str = Field(..., min_length=4, max_length=128)
    placements: List[BrollPlacementItem] = Field(..., min_length=1)


class CalculatePlacementsRequest(BaseModel):
    clips: List[Dict[str, Any]] = Field(..., min_length=1)
    transcript: Optional[List[TranscriptSegment]] = None
    video_duration: float = Field(default=0.0, ge=0.0)


class CalculatedPlacementItem(BaseModel):
    clip: Dict[str, Any]
    start: float
    end: float
    duration: float
    segment_index: int = 0
    text: str = ""
    match: Optional[Dict[str, Any]] = None


class CalculatePlacementsResponse(BaseModel):
    placements: List[CalculatedPlacementItem] = Field(default_factory=list)


class BrollJobStatusResponse(BaseModel):
    job_id: str
    job_type: str
    status: JobStatus
    stage: Optional[str] = None
    progress: int = Field(default=0, ge=0, le=100)
    message: str
    video_id: Optional[str] = None
    segments: Optional[List[TranscriptSegment]] = None
    output_video_id: Optional[str] = None
    error: Optional[str] = None
    upload_retryable: bool = False
    interrupted: bool = False
    can_retry_from_source: bool = False
    rendering_completed: bool = False
    output_persisted: bool = False
    preview_available: bool = False
    download_available: bool = False
    delivery_error: Optional[str] = None
    created_at: str
    updated_at: str


class TimelineSegmentSchema(BaseModel):
    segment_id: str = Field(..., min_length=1, max_length=64)
    segment_type: SegmentType
    order: int = Field(default=0, ge=0)
    source_asset_id: Optional[str] = Field(default=None, max_length=128)
    source_url: Optional[str] = Field(default=None, max_length=2048)
    thumbnail_url: Optional[str] = Field(default=None, max_length=2048)
    title: Optional[str] = Field(default=None, max_length=160)
    subtitle: Optional[str] = Field(default=None, max_length=240)
    start_time: float = Field(default=0.0, ge=0.0)
    duration: float = Field(..., gt=0.0, le=600.0)
    timeline_start: float = Field(default=0.0, ge=0.0)
    timeline_end: float = Field(default=0.0, ge=0.0)
    width: Optional[int] = Field(default=None, ge=0)
    height: Optional[int] = Field(default=None, ge=0)
    aspect_ratio: Optional[str] = Field(default=None, max_length=32)
    fit_mode: FitMode = "cover"
    transition: TransitionType = "none"
    provider: Optional[str] = Field(default=None, max_length=64)
    attribution: Optional[str] = Field(default=None, max_length=160)
    keyword: Optional[str] = Field(default=None, max_length=100)
    background_color: str = Field(default="#14151F", max_length=32)


class TitleCardConfig(BaseModel):
    enabled: bool = False
    title: str = Field(default="", max_length=160)
    subtitle: str = Field(default="", max_length=240)
    duration: float = Field(default=4.0, ge=1.0, le=30.0)
    image_url: Optional[str] = Field(default=None, max_length=2048)
    image_id: Optional[str] = Field(default=None, max_length=128)
    thumbnail_url: Optional[str] = Field(default=None, max_length=2048)
    fit_mode: FitMode = "cover"
    background_color: str = Field(default="#14151F", max_length=32)
    attribution: Optional[str] = Field(default=None, max_length=160)
    transition: TransitionType = "none"


class IntroCardConfig(TitleCardConfig):
    pass


class OutroCardConfig(TitleCardConfig):
    title: str = Field(default="Thank You for Watching", max_length=160)
    subtitle: str = Field(default="Like, Share & Subscribe", max_length=240)


class MixedMediaTimelineRequest(BaseModel):
    video_id: str = Field(..., min_length=4, max_length=128)
    segments: List[TimelineSegmentSchema] = Field(default_factory=list, max_length=40)
    intro: Optional[IntroCardConfig] = None
    outro: Optional[OutroCardConfig] = None
    preserve_original_audio: bool = True


class NormalizedTimelineResponse(BaseModel):
    video_id: str
    segments: List[TimelineSegmentSchema] = Field(default_factory=list)
    total_duration: float
    segment_count: int
