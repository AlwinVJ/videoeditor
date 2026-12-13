from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field, field_validator
from schemas.processing import JobStatus

MediaTypeFilter = Literal["all", "video", "image"]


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
    created_at: str
    updated_at: str
