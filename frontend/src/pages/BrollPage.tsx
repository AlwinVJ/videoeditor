import { Fragment, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowRight,
  AudioLines,
  Brain,
  CheckCircle2,
  FileText,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  UploadCloud,
} from "lucide-react";
import { Badge, ProgressBar } from "@/components/common/Badge";
import { Button } from "@/components/common/Button";
import { Input, StatusBanner } from "@/components/common/Alert";
import { VideoDropzone } from "@/components/upload/VideoDropzone";
import { StockClipCard } from "@/components/broll/StockClipCard";
import { TimelineOverview, placementsToTimelineItems } from "@/components/broll/TimelineOverview";
import { TitleCardsPanel } from "@/components/broll/TitleCardsPanel";
import { MixedMediaTimelineBuilder } from "@/components/broll/MixedMediaTimelineBuilder";
import { useAppStore } from "@/store/useAppStore";
import type { MediaTypeFilter, StockClip } from "@/types/api";
import { formatDuration, formatUploadLimitLabel } from "@/utils/format";

export interface BrollActionHandlers {
  onUploadBrollVideo: (file: File, onProgress?: (pct: number, message?: string) => void) => Promise<void>;
  onCancelBrollUpload?: () => void;
  onTranscribe: () => Promise<void>;
  onGenerateKeywords: () => Promise<void>;
  onSearchSuggested: () => Promise<void>;
  onSearchManual: (query: string, page?: number) => Promise<void>;
  onSyncPlacements: () => Promise<void>;
  onComposeBroll: () => Promise<void>;
  onComposeMixedMedia?: () => Promise<void>;
  onRetryBrollUpload?: () => Promise<void>;
  onRefreshBrollVideoUrl: () => Promise<void>;
}

function escapeRegExp(str: string) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function renderHighlightedTranscriptText(
  text: string,
  keywords: string[] | null,
  onClickKeyword: (term: string) => void
) {
  const terms = (keywords || [])
    .map((k) => k.trim())
    .filter((k) => k.length >= 3);
  if (terms.length === 0) return text;

  const pattern = new RegExp(`\\b(${terms.map(escapeRegExp).join("|")})\\b`, "gi");
  const parts = text.split(pattern);
  if (parts.length <= 1) return text;

  return parts.map((part, idx) => {
    const matched = terms.some((t) => t.toLowerCase() === part.toLowerCase());
    if (!matched) {
      return <Fragment key={idx}>{part}</Fragment>;
    }
    return (
      <button
        key={idx}
        type="button"
        onClick={() => onClickKeyword(part)}
        title={`Search stock media for "${part}"`}
        className="underline decoration-[#FF8847] decoration-1 underline-offset-4 text-[#FF8847] hover:text-[#FFA875]"
      >
        {part}
      </button>
    );
  });
}

export function BrollPage({ handlers }: { handlers?: BrollActionHandlers }) {
  const navigate = useNavigate();
  const [brollUploadPct, setBrollUploadPct] = useState<number | null>(null);
  const [brollUploadStatus, setBrollUploadStatus] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [manualInput, setManualInput] = useState("");
  const [clipTab, setClipTab] = useState<"suggested" | "manual">("suggested");
  const [keywordsLoading, setKeywordsLoading] = useState(false);
  const [suggestedLoading, setSuggestedLoading] = useState(false);
  const [manualLoading, setManualLoading] = useState(false);
  const [showTargetUploader, setShowTargetUploader] = useState(false);

  const {
    backendHealth,
    limitsConfig,
    processedVideo,
    brollTargetVideo,
    brollTranscriptionStatus,
    brollTranscriptionProgress,
    brollTranscriptionMessage,
    brollTranscriptionError,
    transcript,
    keywords,
    keywordsError,
    suggestedClips,
    suggestedError,
    manualQuery,
    manualPage,
    manualClips,
    manualError,
    mediaFilter,
    selectedClips,
    placements,
    timelineSegments,
    introConfig,
    outroConfig,
    previewSegmentId,
    brollComposeStatus,
    brollComposeStage,
    brollComposeProgress,
    brollComposeMessage,
    brollComposeError,
    brollComposeUploadRetryable,
    videoDeleting,
    setBrollTargetVideo,
    setMediaFilter,
    toggleClipSelection,
    removeSelectedClip,
    updatePlacementTime,
    setIntroConfig,
    setOutroConfig,
    setPreviewSegmentId,
    addTimelineSegment,
    updateTimelineSegment,
    removeTimelineSegment,
    moveTimelineSegment,
    reorderTimelineSegments,
    initOriginalTimelineSegment,
  } = useAppStore();

  const activeLimits = limitsConfig ?? backendHealth?.limits;
  const maxUploadMb = activeLimits?.max_upload_size_mb ?? 1024;
  const maxUploadBytes = activeLimits?.max_upload_size_bytes ?? maxUploadMb * 1024 * 1024;
  const maxUploadLabel = formatUploadLimitLabel(maxUploadMb, activeLimits?.max_upload_size_display);
  const activeVideo = brollTargetVideo ?? processedVideo;
  const totalDuration =
    activeVideo?.metadata?.duration ||
    (transcript && transcript.length > 0 ? Math.max(...transcript.map((s) => s.end)) : 0);

  const isTranscribing =
    brollTranscriptionStatus === "queued" || brollTranscriptionStatus === "processing";
  const isComposing =
    brollComposeStatus === "queued" || brollComposeStatus === "processing";

  const selectedKeys = new Set(
    selectedClips.map((c) => `${c.media_type || "video"}:${String(c.id)}`)
  );
  const hasMixedMediaSequence =
    timelineSegments.length > 0 || introConfig.enabled || outroConfig.enabled;

  const imageChoices = useMemo(() => {
    const merged = [...(suggestedClips || []), ...(manualClips || [])];
    const seen = new Set<string>();
    const out: StockClip[] = [];
    for (const item of merged) {
      if (item.media_type !== "image") continue;
      const key = String(item.id);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  }, [manualClips, suggestedClips]);

  const handleAddClipToSequence = (clip: StockClip) => {
    if (timelineSegments.length === 0 && activeVideo) {
      initOriginalTimelineSegment(activeVideo);
    }
    const isImage = clip.media_type === "image";
    const defaultDur = isImage
      ? 4.0
      : Math.max(1.0, Math.min(10.0, Number(clip.duration) || 4.0));
    addTimelineSegment({
      segment_id: `seg_${isImage ? "img" : "vid"}_${clip.id}_${Date.now().toString(36)}`,
      segment_type: isImage ? "stock_image" : "stock_video",
      source_asset_id: String(clip.id),
      source_url: clip.download_url || clip.preview_url,
      thumbnail_url: clip.thumbnail_url || clip.preview_url,
      title: clip.keyword || (isImage ? "Stock Image" : "Stock Video"),
      start_time: 0,
      duration: defaultDur,
      width: clip.width,
      height: clip.height,
      fit_mode: "cover",
      transition: "none",
      provider: clip.provider || "pixabay",
      attribution: clip.attribution || (clip.user ? `Pixabay · ${clip.user}` : "Pixabay"),
      keyword: clip.keyword,
    });
  };

  const handleAddOriginalSegment = () => {
    if (!activeVideo) return;
    const dur = Math.max(1, Number((activeVideo.metadata?.duration ?? 4).toFixed(1)));
    addTimelineSegment({
      segment_id: `orig_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      segment_type: "original_video",
      source_asset_id: activeVideo.videoId,
      source_url: activeVideo.previewUrl,
      title: activeVideo.filename,
      start_time: 0,
      duration: dur,
      width: activeVideo.metadata?.width ?? null,
      height: activeVideo.metadata?.height ?? null,
      fit_mode: "contain",
      transition: "none",
      provider: "uploaded",
    });
  };

  const handleUseAsIntro = (clip: StockClip) => {
    setIntroConfig({
      enabled: true,
      title: introConfig.title || activeVideo?.filename.replace(/\.[^.]+$/, "") || "Welcome",
      image_url: clip.download_url || clip.preview_url,
      image_id: String(clip.id),
      thumbnail_url: clip.thumbnail_url || clip.preview_url,
      attribution: clip.attribution || (clip.user ? `Pixabay · ${clip.user}` : "Pixabay"),
    });
    setPreviewSegmentId("__intro__");
  };

  const handleUseAsOutro = (clip: StockClip) => {
    setOutroConfig({
      enabled: true,
      image_url: clip.download_url || clip.preview_url,
      image_id: String(clip.id),
      thumbnail_url: clip.thumbnail_url || clip.preview_url,
      attribution: clip.attribution || (clip.user ? `Pixabay · ${clip.user}` : "Pixabay"),
    });
    setPreviewSegmentId("__outro__");
  };

  const handleUpload = async (file: File) => {
    setUploadError(null);
    if (!handlers) return;
    setBrollUploadPct(0);
    setBrollUploadStatus("Initializing Backblaze B2 upload...");
    try {
      await handlers.onUploadBrollVideo(file, (pct, message) => {
        setBrollUploadPct(pct);
        if (message) setBrollUploadStatus(message);
      });
      setShowTargetUploader(false);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setBrollUploadPct(null);
      setBrollUploadStatus(null);
    }
  };

  const handleSearchKeyword = async (term: string) => {
    if (!handlers || !term.trim()) return;
    setManualInput(term);
    setClipTab("manual");
    setManualLoading(true);
    try {
      await handlers.onSearchManual(term.trim());
    } finally {
      setManualLoading(false);
    }
  };

  const handleToggleClip = async (clip: (typeof selectedClips)[number]) => {
    toggleClipSelection(clip);
    if (handlers) {
      await handlers.onSyncPlacements();
    }
  };

  const handleRemoveClip = async (clipId: string | number) => {
    removeSelectedClip(clipId);
    if (handlers) {
      await handlers.onSyncPlacements();
    }
  };

  const rawDisplayClips = clipTab === "suggested" ? suggestedClips : manualClips;
  const filteredClips =
    rawDisplayClips === null
      ? null
      : rawDisplayClips.filter((clip) => {
          if (mediaFilter === "video") return clip.media_type !== "image";
          if (mediaFilter === "image") return clip.media_type === "image";
          return true;
        });

  const suggestedCount = selectedClips.filter((c) => c.source_type !== "manual").length;
  const manualCount = selectedClips.filter((c) => c.source_type === "manual").length;

  return (
    <div className="space-y-8 pb-8">
      {/* Header matching Reference 3 */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#211C18] pb-5">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#8C8277]">
            AI B-ROLL · MIXED MEDIA
          </div>
          <h1 className="mt-1 font-editorial text-5xl leading-none text-[#F2EEE8]">
            Fill in the picture
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {activeVideo && (
            <button
              type="button"
              onClick={() => setShowTargetUploader((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#29231F] bg-[#141210] px-3.5 py-1.5 text-xs text-[#A49B91] transition-colors hover:border-[#3A312B] hover:text-[#F2EEE8]"
            >
              <UploadCloud className="h-3.5 w-3.5 text-[#FF8847]" />
              {showTargetUploader ? "Hide Upload" : "Change Target Video"}
            </button>
          )}
          <Button variant="outline" size="sm" onClick={() => navigate("/preview")}>
            Preview
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Main Split Workspace matching Reference 3: Left Media Discovery (7 cols) + Right Transcript (5 cols) */}
      <div className="grid gap-8 lg:grid-cols-12">
        {/* Left: Stock Media Discovery */}
        <div className="space-y-5 lg:col-span-7">
          {/* Search Input matching Reference 3 */}
          <form
            className="flex items-center gap-2 border-b border-[#29231F] pb-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!handlers) return;
              setClipTab("manual");
              setManualLoading(true);
              try {
                await handlers.onSearchManual(manualInput);
              } finally {
                setManualLoading(false);
              }
            }}
          >
            <Search className="h-4 w-4 shrink-0 text-[#7D756C]" />
            <input
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              placeholder="Search stock media..."
              aria-label="Manual stock footage search query"
              className="h-9 flex-1 bg-transparent text-base text-[#F2EEE8] placeholder-[#6E665E] focus:outline-none sm:text-lg"
            />
            <Button type="submit" variant="secondary" size="sm" disabled={manualLoading}>
              {manualLoading ? "..." : "Search"}
            </Button>
          </form>

          {/* Filters + Source Mode + Result Count */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Media type filter"
                className="inline-flex flex-wrap items-center gap-1.5"
              >
                {(
                  [
                    { value: "all", label: "All media" },
                    { value: "video", label: "Stock Videos" },
                    { value: "image", label: "Images" },
                  ] as { value: MediaTypeFilter; label: string }[]
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setMediaFilter(opt.value)}
                    className={`rounded-full border px-3 py-1 text-xs transition-colors ${
                      mediaFilter === opt.value
                        ? "border-[#F2EEE8] bg-[#F2EEE8] font-semibold text-black"
                        : "border-[#29231F] bg-[#141210] font-medium text-[#A49B91] hover:text-[#F2EEE8]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="inline-flex rounded-full border border-[#29231F] bg-[#12100E] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setClipTab("suggested")}
                  className={`rounded-full px-2.5 py-0.5 font-medium transition-colors ${
                    clipTab === "suggested"
                      ? "bg-[#FF8847] text-[#140E0A]"
                      : "text-[#A49B91] hover:text-[#F2EEE8]"
                  }`}
                >
                  AI Suggested {suggestedClips ? `(${suggestedClips.length})` : ""}
                </button>
                <button
                  type="button"
                  onClick={() => setClipTab("manual")}
                  className={`rounded-full px-2.5 py-0.5 font-medium transition-colors ${
                    clipTab === "manual"
                      ? "bg-[#FF8847] text-[#140E0A]"
                      : "text-[#A49B91] hover:text-[#F2EEE8]"
                  }`}
                >
                  Manual Results {manualClips ? `(${manualClips.length})` : ""}
                </button>
              </div>
            </div>

            <div className="flex items-center gap-3">
              {clipTab === "suggested" && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={suggestedLoading}
                  onClick={async () => {
                    if (!handlers) return;
                    setSuggestedLoading(true);
                    try {
                      await handlers.onSearchSuggested();
                    } finally {
                      setSuggestedLoading(false);
                    }
                  }}
                >
                  <Sparkles className="h-3.5 w-3.5 text-[#FF8847]" />
                  {suggestedLoading ? "Searching Pixabay..." : "Find Suggested Clips"}
                </Button>
              )}
              <span className="font-mono text-xs text-[#8C8277]">
                {filteredClips ? `${filteredClips.length} results` : "0 results"}
              </span>
            </div>
          </div>

          {clipTab === "suggested" && suggestedError && (
            <StatusBanner
              variant="error"
              title="Suggested stock search failed"
              description={suggestedError}
            />
          )}
          {clipTab === "manual" && manualError && (
            <StatusBanner
              variant="error"
              title="Manual stock search failed"
              description={manualError}
            />
          )}

          {/* Gallery Results Grid */}
          {filteredClips === null ? (
            <div className="rounded-2xl border border-dashed border-[#332B25] bg-[#12100E] px-6 py-12 text-center">
              {clipTab === "suggested" ? (
                <p className="mx-auto max-w-md text-xs leading-relaxed text-[#A49B91]">
                  Transcribe your video on the right, generate AI keywords, then click{" "}
                  <strong className="text-[#F2EEE8]">Find Suggested Clips</strong> — or search any
                  topic in the bar above.
                </p>
              ) : (
                <p className="mx-auto max-w-md text-xs leading-relaxed text-[#A49B91]">
                  Search Pixabay for stock videos or images (e.g., &ldquo;Nature&rdquo;,
                  &ldquo;Technology&rdquo;, &ldquo;Coffee&rdquo;) using the search field above.
                </p>
              )}
            </div>
          ) : filteredClips.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#332B25] bg-[#12100E] px-6 py-10 text-center text-xs text-[#A49B91]">
              {clipTab === "manual" && manualQuery
                ? `No matching stock media found for "${manualQuery}".`
                : "No matching stock media found for the active filter."}
            </div>
          ) : (
            <div className="space-y-4">
              {clipTab === "suggested" && totalDuration > 0 && (
                <TimelineOverview
                  title="Suggested Timeline Placements"
                  totalDuration={totalDuration}
                  items={filteredClips
                    .filter((c) => Boolean(c.suggested_placement))
                    .map((c, idx) => ({
                      id: c.id,
                      label: `#${idx + 1}`,
                      start: c.suggested_placement?.start ?? 0,
                      end: c.suggested_placement?.end ?? 0,
                      segmentIndex: c.suggested_placement?.segment_index ?? idx,
                      detailLabel: c.keyword,
                    }))}
                />
              )}

              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {filteredClips.map((clip, idx) => (
                  <StockClipCard
                    key={`${clipTab}-${clip.media_type || "video"}-${clip.id}`}
                    clip={clip}
                    index={idx}
                    isSelected={selectedKeys.has(
                      `${clip.media_type || "video"}:${String(clip.id)}`
                    )}
                    totalVideoDuration={totalDuration}
                    onToggleSelect={handleToggleClip}
                    onAddToSequence={handleAddClipToSequence}
                    onUseAsIntro={clip.media_type === "image" ? handleUseAsIntro : undefined}
                    onUseAsOutro={clip.media_type === "image" ? handleUseAsOutro : undefined}
                  />
                ))}
              </div>

              {clipTab === "manual" && manualQuery && (
                <div className="flex justify-center pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={manualLoading}
                    onClick={async () => {
                      if (!handlers) return;
                      setManualLoading(true);
                      try {
                        await handlers.onSearchManual(manualQuery, manualPage + 1);
                      } finally {
                        setManualLoading(false);
                      }
                    }}
                  >
                    {manualLoading ? "Loading..." : "Load More Results"}
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: Target Video + Transcription + Clickable Highlights Panel */}
        <aside className="space-y-5 border-t border-[#211C18] pt-5 lg:col-span-5 lg:border-l lg:border-t-0 lg:pl-7 lg:pt-0">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-editorial text-2xl text-[#F2EEE8]">Transcript</h2>
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#8C8277]">
              ORIGINAL VIDEO
            </span>
          </div>

          <p className="text-xs leading-relaxed text-[#A49B91]">
            Tap a highlighted word to search for matching media, or transcribe audio to extract
            visual keywords automatically.
          </p>

          {/* Compact Target Uploader & Transcribe Controls */}
          <div className="space-y-3 rounded-xl border border-[#241F1B] bg-[#12100E] p-4">
            {activeVideo ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-[#34D399]/35 bg-[#34D399]/10 px-3 py-2">
                <div className="flex min-w-0 items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[#34D399]" />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium text-[#F2EEE8]">
                      {activeVideo.filename}
                    </div>
                    <div className="font-mono text-[10px] text-[#6EE7B7]">
                      {brollTargetVideo ? "Target video loaded" : "Transferred from Editor"}
                      {activeVideo.metadata?.duration
                        ? ` · ${formatDuration(activeVideo.metadata.duration)}`
                        : ""}
                    </div>
                  </div>
                </div>
                {brollTargetVideo && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Clear target video"
                    onClick={() => setBrollTargetVideo(null)}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-[#A49B91] hover:text-red-300" />
                  </Button>
                )}
              </div>
            ) : (
              <div className="text-xs text-[#8C8277]">
                Upload a video or process one in Video Editor first.
              </div>
            )}

            {(!activeVideo || showTargetUploader) && (
              <VideoDropzone
                accept=".mp4,.mov,.avi,video/mp4,video/quicktime,video/x-msvideo"
                allowedExtensions={[".mp4", ".mov", ".avi"]}
                maxSizeMb={maxUploadMb}
                maxSizeBytes={maxUploadBytes}
                maxSizeDisplay={maxUploadLabel}
                title="Drag & drop your video here"
                subtitle={`MP4, MOV, AVI · Max ${maxUploadLabel}`}
                buttonLabel="Choose Video"
                compact
                disabled={isTranscribing || isComposing || videoDeleting}
                uploadProgress={brollUploadPct}
                uploadStatusText={brollUploadStatus}
                onFileSelected={handleUpload}
                onCancelUpload={handlers?.onCancelBrollUpload}
              />
            )}

            {uploadError && (
              <StatusBanner variant="error" title="Upload failed" description={uploadError} />
            )}

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                size="sm"
                className="flex-1"
                disabled={isTranscribing || videoDeleting}
                onClick={() => handlers?.onTranscribe()}
              >
                <AudioLines className="h-3.5 w-3.5" />
                {isTranscribing ? "Transcribing..." : "Start Transcription"}
              </Button>

              {transcript && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={keywordsLoading}
                  onClick={async () => {
                    if (!handlers) return;
                    setKeywordsLoading(true);
                    try {
                      await handlers.onGenerateKeywords();
                    } finally {
                      setKeywordsLoading(false);
                    }
                  }}
                >
                  <Brain className="h-3.5 w-3.5 text-[#FF8847]" />
                  {keywordsLoading ? "Extracting..." : "Generate Keywords"}
                </Button>
              )}
            </div>

            {isTranscribing && (
              <div className="space-y-1.5 pt-1">
                <ProgressBar value={brollTranscriptionProgress} />
                <p className="text-xs text-[#FFA875]">{brollTranscriptionMessage}</p>
              </div>
            )}

            {brollTranscriptionError && (
              <StatusBanner
                variant="error"
                title="Transcription failed"
                description={brollTranscriptionError}
              />
            )}
          </div>

          {keywordsError && (
            <StatusBanner
              variant="error"
              title="Keyword generation failed"
              description={keywordsError}
            />
          )}

          {/* Timestamped Transcript List matching Reference 3 */}
          {transcript === null ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#332B25] bg-[#12100E] px-4 py-10 text-center">
              <FileText className="mb-2 h-6 w-6 text-[#6E665E]" />
              <span className="text-xs text-[#8C8277]">Your transcript will appear here...</span>
            </div>
          ) : (
            <div className="max-h-72 space-y-3.5 overflow-y-auto pr-1">
              {transcript.map((seg, i) => (
                <div key={`${seg.start}-${seg.end}-${i}`} className="flex gap-4 text-xs leading-relaxed">
                  <span className="w-11 shrink-0 pt-0.5 font-mono text-[11px] text-[#7D756C]">
                    {formatDuration(seg.start)}
                  </span>
                  <div className="text-[#E5DFD7]">
                    {renderHighlightedTranscriptText(seg.text, keywords, handleSearchKeyword)}
                  </div>
                </div>
              ))}
            </div>
          )}

          {keywords && keywords.length > 0 && (
            <div className="space-y-2 border-t border-[#211C18] pt-3">
              <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#8C8277]">
                AI Visual Keywords
              </div>
              <div className="flex flex-wrap gap-1.5">
                {keywords.map((kw) => (
                  <button
                    key={kw}
                    type="button"
                    onClick={() => handleSearchKeyword(kw)}
                    className="inline-flex items-center gap-1 rounded-full border border-[#FF8847]/35 bg-[#FF8847]/10 px-2.5 py-1 text-[11px] font-medium text-[#FFA875] transition-colors hover:bg-[#FF8847]/20"
                  >
                    <Search className="h-2.5 w-2.5" />
                    {kw}
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* Mixed-Media Sequence Editor matching Reference 3 */}
      <MixedMediaTimelineBuilder
        activeVideo={activeVideo}
        segments={timelineSegments}
        intro={introConfig}
        outro={outroConfig}
        previewSegmentId={previewSegmentId}
        disabled={isComposing || videoDeleting}
        onSelectPreview={setPreviewSegmentId}
        onAddOriginalSegment={handleAddOriginalSegment}
        onUpdateSegment={updateTimelineSegment}
        onRemoveSegment={removeTimelineSegment}
        onMoveSegment={moveTimelineSegment}
        onReorderSegments={reorderTimelineSegments}
      />

      {/* Selected Cutaway Placement Controls (when user selects cutaway clips) */}
      {selectedClips.length > 0 && (
        <div className="space-y-4 rounded-2xl border border-[#29231F] bg-[#12100E] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-editorial text-2xl text-[#F2EEE8]">
              Cutaway B-roll Placements ({selectedClips.length})
            </h2>
            <span className="font-mono text-xs text-[#8C8277]">
              {suggestedCount} Suggested · {manualCount} Manual
            </span>
          </div>

          {totalDuration > 0 && placements.length > 0 && (
            <TimelineOverview
              title="Combined Cutaway Timeline"
              totalDuration={totalDuration}
              items={placementsToTimelineItems(placements)}
            />
          )}

          <div className="space-y-2.5">
            {placements.map((p, idx) => {
              const isManual = p.clip.source_type === "manual";
              const invalidRange = p.start >= p.end;
              return (
                <div
                  key={`place-${p.clip.id}`}
                  className="flex flex-col gap-3 rounded-xl border border-[#241F1B] bg-[#0E0C0A] p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-xs font-medium text-[#F2EEE8]">
                        #{idx + 1} {p.clip.keyword || `Clip #${p.clip.id}`}
                      </span>
                      <Badge variant={isManual ? "cyan" : "coral"}>
                        {isManual ? "MANUAL" : "AI"}
                      </Badge>
                    </div>
                    <div className="truncate text-[11px] text-[#8C8277]">
                      {p.text || "Custom timeline placement"}
                    </div>
                    {invalidRange && (
                      <div className="text-[11px] text-red-400">
                        Start must be less than End
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <Input
                      type="number"
                      step="0.5"
                      min={0}
                      aria-label={`Start time for clip ${p.clip.id}`}
                      value={p.start}
                      disabled={isComposing}
                      onChange={(e) =>
                        updatePlacementTime(
                          p.clip.id,
                          Math.max(0, Number(e.target.value) || 0),
                          p.end
                        )
                      }
                      className="h-8 w-20 text-xs"
                    />
                    <span className="text-xs text-[#7D756C]">→</span>
                    <Input
                      type="number"
                      step="0.5"
                      min={0.1}
                      aria-label={`End time for clip ${p.clip.id}`}
                      value={p.end}
                      disabled={isComposing}
                      onChange={(e) =>
                        updatePlacementTime(
                          p.clip.id,
                          p.start,
                          Math.max(0.1, Number(e.target.value) || 0.1)
                        )
                      }
                      className="h-8 w-20 text-xs"
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={isComposing}
                      aria-label={`Remove Clip #${p.clip.id}`}
                      onClick={() => handleRemoveClip(p.clip.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-[#8C8277] hover:text-red-400" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Bottom Intro & Outro Cards matching Reference 3 */}
      <TitleCardsPanel
        intro={introConfig}
        outro={outroConfig}
        imageChoices={imageChoices}
        disabled={isComposing || videoDeleting}
        onChangeIntro={setIntroConfig}
        onChangeOutro={setOutroConfig}
      />

      {/* Render / Export Bar */}
      <div className="rounded-2xl border border-[#29231F] bg-[#141210] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="font-editorial text-2xl text-[#F2EEE8]">Ready to render?</div>
            <div className="text-xs text-[#A49B91]">
              Compose your sequence, intro/outro cards, and B-roll clips into a final MP4.
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {brollComposeStatus === "completed" && (
              <Button variant="emerald" size="sm" onClick={() => navigate("/preview")}>
                Preview Result
              </Button>
            )}
            <Button
              variant="primary"
              disabled={
                (!hasMixedMediaSequence && selectedClips.length === 0) ||
                !activeVideo ||
                isComposing ||
                videoDeleting
              }
              onClick={() => {
                if (hasMixedMediaSequence && handlers?.onComposeMixedMedia) {
                  handlers.onComposeMixedMedia();
                } else {
                  handlers?.onComposeBroll();
                }
              }}
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              {isComposing
                ? brollComposeStage === "uploading"
                  ? "Uploading output..."
                  : brollComposeStage === "verifying"
                    ? "Verifying upload..."
                    : `Generating (${brollComposeProgress}%)...`
                : hasMixedMediaSequence
                  ? "Generate Final Video"
                  : "Generate B-roll"}
            </Button>
          </div>
        </div>

        {isComposing && (
          <div className="mt-4 space-y-1.5">
            <ProgressBar value={brollComposeProgress} />
            <p className="text-xs text-[#FFA875]">{brollComposeMessage}</p>
          </div>
        )}

        {brollComposeError && (
          <div className="mt-4 space-y-2">
            <StatusBanner
              variant="error"
              title={
                brollComposeUploadRetryable
                  ? "Cloud storage upload failed"
                  : "B-roll Generation Error"
              }
              description={brollComposeError}
            />
            {brollComposeUploadRetryable && handlers?.onRetryBrollUpload && (
              <div className="flex justify-end">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => handlers.onRetryBrollUpload?.()}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Retry Cloud Upload
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
