import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AudioLines,
  Brain,
  CheckCircle2,
  FileText,
  ImagePlus,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";
import { Card, StepBadge } from "@/components/common/Card";
import { Badge, ProgressBar } from "@/components/common/Badge";
import { Button } from "@/components/common/Button";
import { Input, StatusBanner } from "@/components/common/Alert";
import { VideoDropzone } from "@/components/upload/VideoDropzone";
import { VideoPlayer } from "@/components/preview/VideoPlayer";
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
    (transcript && transcript.length > 0
      ? Math.max(...transcript.map((s) => s.end))
      : 0);

  const isTranscribing =
    brollTranscriptionStatus === "queued" || brollTranscriptionStatus === "processing";
  const isComposing =
    brollComposeStatus === "queued" || brollComposeStatus === "processing";

  const selectedKeys = new Set(
    selectedClips.map((c) => `${c.media_type || "video"}:${String(c.id)}`)
  );
  const hasMixedMediaSequence =
    timelineSegments.length > 0 || introConfig.enabled || outroConfig.enabled;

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
      attribution: clip.attribution || (clip.user ? `Pixabay • ${clip.user}` : "Pixabay"),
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
      attribution: clip.attribution || (clip.user ? `Pixabay • ${clip.user}` : "Pixabay"),
    });
    setPreviewSegmentId("__intro__");
  };

  const handleUseAsOutro = (clip: StockClip) => {
    setOutroConfig({
      enabled: true,
      image_url: clip.download_url || clip.preview_url,
      image_id: String(clip.id),
      thumbnail_url: clip.thumbnail_url || clip.preview_url,
      attribution: clip.attribution || (clip.user ? `Pixabay • ${clip.user}` : "Pixabay"),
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
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setBrollUploadPct(null);
      setBrollUploadStatus(null);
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

  const suggestedCount = selectedClips.filter((c) => c.source_type !== "manual").length;
  const manualCount = selectedClips.filter((c) => c.source_type === "manual").length;

  return (
    <div className="space-y-6">
      {/* Header matching Reference Image 2 */}
      <div className="flex flex-wrap items-center gap-3.5">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#6D4AFF]/25 to-[#4C2EC9]/25 text-[#9B82FF] ring-1 ring-[#6D4AFF]/40">
          <ImagePlus className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
            AI <span className="text-[#7C5CFC]">B-roll</span>
          </h1>
          <p className="mt-0.5 text-sm text-[#8D91A5]">
            Add relevant B-roll clips to your video using AI-powered transcription.
          </p>
        </div>
      </div>

      {/* Main 2-column studio layout matching Reference Image 2 */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* LEFT COLUMN (Steps 1, 2, Transcript + Keywords) */}
        <div className="space-y-4 lg:col-span-5">
          {/* Step 1: Upload Your Video */}
          <Card className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <StepBadge step={1} />
                <h2 className="text-sm font-semibold text-white">Upload Your Video</h2>
              </div>
              {activeVideo && (
                <Badge variant="emerald">
                  {brollTargetVideo ? "Uploaded" : "From Editor"}
                </Badge>
              )}
            </div>

            {activeVideo && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-[#10B981]/50 bg-[#10B981]/10 px-3 py-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[#10B981]" />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-white">
                      {activeVideo.filename}
                    </div>
                    <div className="text-[11px] text-[#34D399]">
                      Ready for B-roll transcription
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
                    <Trash2 className="h-3.5 w-3.5 text-[#9CA3AF] hover:text-red-400" />
                  </Button>
                )}
              </div>
            )}

            <VideoDropzone
              accept=".mp4,.mov,.avi,video/mp4,video/quicktime,video/x-msvideo"
              allowedExtensions={[".mp4", ".mov", ".avi"]}
              maxSizeMb={maxUploadMb}
              maxSizeBytes={maxUploadBytes}
              maxSizeDisplay={maxUploadLabel}
              title="Drag & drop your video here"
              subtitle={`or click to browse • Supported: MP4, MOV, AVI | Max ${maxUploadLabel}`}
              buttonLabel="Choose Video"
              compact
              disabled={isTranscribing || isComposing}
              uploadProgress={brollUploadPct}
              uploadStatusText={brollUploadStatus}
              onFileSelected={handleUpload}
              onCancelUpload={handlers?.onCancelBrollUpload}
            />

            {uploadError && (
              <StatusBanner variant="error" title="Upload failed" description={uploadError} />
            )}
          </Card>

          {/* Step 2: Transcribe Audio */}
          <Card className="space-y-3">
            <div className="flex items-center gap-2.5">
              <StepBadge step={2} />
              <h2 className="text-sm font-semibold text-white">Transcribe Audio</h2>
            </div>
            <p className="text-xs text-[#8D91A5]">
              Extract the transcript from your video to find relevant moments.
            </p>
            <Button
              variant="primary"
              className="w-full"
              disabled={isTranscribing}
              onClick={() => handlers?.onTranscribe()}
            >
              <AudioLines className="h-4 w-4" />
              {isTranscribing ? "Transcribing Audio..." : "Start Transcription"}
            </Button>

            {isTranscribing && (
              <div className="space-y-1.5 pt-1">
                <ProgressBar value={brollTranscriptionProgress} />
                <p className="text-xs text-[#C4B5FD]">{brollTranscriptionMessage}</p>
              </div>
            )}

            {brollTranscriptionError && (
              <StatusBanner
                variant="error"
                title="Transcription failed"
                description={brollTranscriptionError}
              />
            )}
          </Card>

          {/* Transcript & AI Keywords Card matching Reference Image 2 bottom-left */}
          <Card className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <StepBadge completed={Boolean(transcript)} step={2} />
                <h2 className="text-sm font-semibold text-white">Transcript</h2>
              </div>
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
                  <Brain className="h-3.5 w-3.5 text-[#9B82FF]" />
                  {keywordsLoading ? "Extracting..." : "Generate Keywords"}
                </Button>
              )}
            </div>

            {transcript === null ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#2B2E45] bg-[#0E0F17] px-4 py-8 text-center">
                <FileText className="mb-2 h-6 w-6 text-[#555A77]" />
                <span className="text-xs text-[#7A7F99]">Your transcript will appear here...</span>
              </div>
            ) : (
              <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                {transcript.map((seg, i) => (
                  <div
                    key={`${seg.start}-${seg.end}-${i}`}
                    className="rounded-lg border border-[#202338] bg-[#0E0F17] px-3 py-2 text-xs"
                  >
                    <span className="mr-2 font-mono font-semibold text-[#9B82FF]">
                      {formatDuration(seg.start)} - {formatDuration(seg.end)}
                    </span>
                    <span className="text-[#E5E7EB]">{seg.text}</span>
                  </div>
                ))}
              </div>
            )}

            {keywordsError && (
              <StatusBanner
                variant="error"
                title="Keyword generation failed"
                description={keywordsError}
              />
            )}

            {keywords && keywords.length > 0 && (
              <div className="space-y-2 border-t border-[#1E202E] pt-3">
                <div className="text-xs font-semibold text-[#C4B5FD]">AI Visual Keywords</div>
                <div className="flex flex-wrap gap-1.5">
                  {keywords.map((kw) => (
                    <span
                      key={kw}
                      className="inline-flex items-center gap-1 rounded-full border border-[#6D4AFF]/35 bg-[#6D4AFF]/15 px-2.5 py-1 text-[11px] font-medium text-[#E0E7FF]"
                    >
                      <Search className="h-2.5 w-2.5 text-[#9B82FF]" />
                      {kw}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </Card>

          <TitleCardsPanel
            intro={introConfig}
            outro={outroConfig}
            disabled={isComposing}
            onChangeIntro={setIntroConfig}
            onChangeOutro={setOutroConfig}
          />
        </div>

        {/* RIGHT COLUMN (Large Video Stage + Step 3 Choose B-roll Clips + Timeline + Bottom CTA) */}
        <div className="space-y-4 lg:col-span-7">
          <Card className="p-3">
            <VideoPlayer
              src={activeVideo?.previewUrl ?? null}
              emptyMessage="Upload a video or process one in the Editor to preview here."
              onRefreshUrl={handlers?.onRefreshBrollVideoUrl}
            />
          </Card>

          {/* Step 3: Choose B-roll Clips matching Reference Image 2 */}
          <Card className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <StepBadge step={3} />
                <h2 className="text-sm font-semibold text-white">Choose B-roll Clips</h2>
              </div>

              {/* Manual Search box inline matching Reference Image 2 top-right of Step 3 */}
              <form
                className="flex w-full items-center gap-2 sm:w-auto"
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
                <div className="relative flex-1 sm:w-48">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#6B7280]" />
                  <Input
                    value={manualInput}
                    onChange={(e) => setManualInput(e.target.value)}
                    placeholder="Search clips..."
                    aria-label="Manual stock footage search query"
                    className="h-8 pl-8 text-xs"
                  />
                </div>
                <Button type="submit" variant="secondary" size="sm" disabled={manualLoading}>
                  {manualLoading ? "..." : "Search"}
                </Button>
              </form>
            </div>

            {/* Tab Switcher + Media Type Filter (All | Videos | Images) */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E202E] pb-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-[#222436] bg-[#0E0F17] p-0.5">
                  <button
                    type="button"
                    onClick={() => setClipTab("suggested")}
                    className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                      clipTab === "suggested"
                        ? "bg-[#6D4AFF] text-white"
                        : "text-[#8D91A5] hover:text-white"
                    }`}
                  >
                    AI Suggested {suggestedClips ? `(${suggestedClips.length})` : ""}
                  </button>
                  <button
                    type="button"
                    onClick={() => setClipTab("manual")}
                    className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                      clipTab === "manual"
                        ? "bg-[#6D4AFF] text-white"
                        : "text-[#8D91A5] hover:text-white"
                    }`}
                  >
                    Manual Results {manualClips ? `(${manualClips.length})` : ""}
                  </button>
                </div>

                <div
                  role="group"
                  aria-label="Media type filter"
                  className="inline-flex rounded-lg border border-[#222436] bg-[#0E0F17] p-0.5"
                >
                  {(
                    [
                      { value: "all", label: "All" },
                      { value: "video", label: "Videos" },
                      { value: "image", label: "Images" },
                    ] as { value: MediaTypeFilter; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setMediaFilter(opt.value)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        mediaFilter === opt.value
                          ? "bg-[#1E2238] text-white"
                          : "text-[#8D91A5] hover:text-white"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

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
                  <Sparkles className="h-3.5 w-3.5 text-[#9B82FF]" />
                  {suggestedLoading ? "Searching Pixabay..." : "Find Suggested Clips"}
                </Button>
              )}
            </div>

            {clipTab === "suggested" ? (
              <div className="space-y-4">
                {suggestedError && (
                  <StatusBanner
                    variant="error"
                    title="Suggested stock search failed"
                    description={suggestedError}
                  />
                )}

                {suggestedClips === null ? (
                  <div className="rounded-xl border border-dashed border-[#2B2E45] bg-[#0E0F17] px-4 py-8 text-center">
                    <p className="text-xs text-[#8D91A5]">
                      Transcribe your video, generate AI keywords, then click{" "}
                      <strong className="text-white">Find Suggested Clips</strong> to browse matching Pixabay footage.
                    </p>
                  </div>
                ) : suggestedClips.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#2B2E45] bg-[#0E0F17] px-4 py-6 text-center text-xs text-[#8D91A5]">
                    No matching stock footage found for the generated keywords.
                  </div>
                ) : (
                  <>
                    {totalDuration > 0 && (
                      <TimelineOverview
                        title="Suggested Timeline Placements"
                        totalDuration={totalDuration}
                        items={suggestedClips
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
                    <div className="grid gap-3 sm:grid-cols-2">
                      {suggestedClips.map((clip, idx) => (
                        <StockClipCard
                          key={`sug-${clip.media_type || "video"}-${clip.id}`}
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
                  </>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {manualError && (
                  <StatusBanner
                    variant="error"
                    title="Manual stock search failed"
                    description={manualError}
                  />
                )}

                {manualClips === null ? (
                  <div className="rounded-xl border border-dashed border-[#2B2E45] bg-[#0E0F17] px-4 py-8 text-center text-xs text-[#8D91A5]">
                    Enter any topic in the search box above (e.g., &ldquo;Artificial Intelligence&rdquo;,
                    &ldquo;Robotics&rdquo;, &ldquo;Nature&rdquo;) to find stock videos or images.
                  </div>
                ) : manualClips.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#2B2E45] bg-[#0E0F17] px-4 py-6 text-center text-xs text-[#8D91A5]">
                    No matching stock media found for &ldquo;{manualQuery}&rdquo;.
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      {manualClips.map((clip, idx) => (
                        <StockClipCard
                          key={`man-${clip.media_type || "video"}-${clip.id}`}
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
                    {manualQuery && (
                      <div className="flex justify-center">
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
            )}
          </Card>

          <MixedMediaTimelineBuilder
            activeVideo={activeVideo}
            segments={timelineSegments}
            intro={introConfig}
            outro={outroConfig}
            previewSegmentId={previewSegmentId}
            disabled={isComposing}
            onSelectPreview={setPreviewSegmentId}
            onAddOriginalSegment={handleAddOriginalSegment}
            onUpdateSegment={updateTimelineSegment}
            onRemoveSegment={removeTimelineSegment}
            onMoveSegment={moveTimelineSegment}
            onReorderSegments={reorderTimelineSegments}
          />

          {/* Selected Timeline Placement Controls */}
          {selectedClips.length > 0 && (
            <Card className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-white">
                  Selected Timeline Placements ({selectedClips.length})
                </h2>
                <span className="text-xs text-[#8D91A5]">
                  {suggestedCount} Suggested • {manualCount} Manual
                </span>
              </div>

              {totalDuration > 0 && placements.length > 0 && (
                <TimelineOverview
                  title="Combined Timeline"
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
                      className="flex flex-col gap-3 rounded-xl border border-[#222436] bg-[#0E0F17] p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-xs font-semibold text-white">
                            #{idx + 1} {p.clip.keyword || `Clip #${p.clip.id}`}
                          </span>
                          <Badge variant={isManual ? "cyan" : "violet"}>
                            {isManual ? "MANUAL" : "AI"}
                          </Badge>
                        </div>
                        <div className="truncate text-[11px] text-[#7A7F99]">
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
                        <span className="text-xs text-[#6B7280]">→</span>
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
                          <Trash2 className="h-3.5 w-3.5 text-[#8D91A5] hover:text-red-400" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}

          {/* Bottom Generate B-roll Strip matching Reference Image 2 */}
          <div className="rounded-xl border border-[#32295E] bg-gradient-to-r from-[#1A1635] via-[#17152B] to-[#14151F] p-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#6D4AFF]/20 text-[#9B82FF]">
                  <Wand2 className="h-4 w-4" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-white">Ready to Add B-roll?</div>
                  <div className="text-xs text-[#8D91A5]">
                    Click below to process your video with selected clips.
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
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
                    isComposing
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
              <div className="mt-3 space-y-1.5">
                <ProgressBar value={brollComposeProgress} />
                <p className="text-xs text-[#C4B5FD]">{brollComposeMessage}</p>
              </div>
            )}

            {brollComposeError && (
              <div className="mt-3 space-y-2">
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
      </div>
    </div>
  );
}
