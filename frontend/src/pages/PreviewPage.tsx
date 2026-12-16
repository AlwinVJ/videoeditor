import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  Download,
  Film,
  Maximize2,
  MoveHorizontal,
  Pause,
  Play,
  RefreshCw,
  SkipBack,
  SkipForward,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Button } from "@/components/common/Button";
import { StatusBanner } from "@/components/common/Alert";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { VideoPlayer } from "@/components/preview/VideoPlayer";
import { useClearVideoWorkspace } from "@/hooks/useWorkflowHandlers";
import { classifyMediaError, getVideoStreamUrl } from "@/services/videoService";
import { useAppStore } from "@/store/useAppStore";
import { cn } from "@/utils/cn";
import { GENERIC_ERROR_MESSAGE, logDiagnosticError, toUserErrorMessage } from "@/utils/errors";
import { formatDuration } from "@/utils/format";

export interface PreviewActionHandlers {
  onDownloadVideo: (videoId: string) => Promise<void>;
  onRefreshPreviewUrls: () => Promise<void>;
  onClearVideo?: () => Promise<void>;
}

interface CompareVideoStageProps {
  originalUrl: string | null;
  processedUrl: string | null;
  originalVideoId?: string | null;
  processedVideoId?: string | null;
  onRefreshUrls?: () => Promise<void>;
}

function CompareVideoStage({
  originalUrl,
  processedUrl,
  originalVideoId,
  processedVideoId,
  onRefreshUrls,
}: CompareVideoStageProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const origRef = useRef<HTMLVideoElement | null>(null);
  const procRef = useRef<HTMLVideoElement | null>(null);

  const [splitPct, setSplitPct] = useState(50);
  const [dragging, setDragging] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [procError, setProcError] = useState(false);
  const [origError, setOrigError] = useState(false);
  const [procOverrideSrc, setProcOverrideSrc] = useState<string | null>(null);
  const [origOverrideSrc, setOrigOverrideSrc] = useState<string | null>(null);
  const [procRecoveryAttempted, setProcRecoveryAttempted] = useState(false);
  const [origRecoveryAttempted, setOrigRecoveryAttempted] = useState(false);
  const [procErrorMsg, setProcErrorMsg] = useState(
    "Processed video preview is unavailable right now."
  );
  const [refreshing, setRefreshing] = useState(false);

  const activeProcessedUrl = procOverrideSrc ?? processedUrl;
  const activeOriginalUrl = origOverrideSrc ?? originalUrl;

  useEffect(() => {
    setProcError(false);
    setOrigError(false);
    setProcOverrideSrc(null);
    setOrigOverrideSrc(null);
    setProcRecoveryAttempted(false);
    setOrigRecoveryAttempted(false);
    setProcErrorMsg("Processed video preview is unavailable right now.");
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
  }, [originalUrl, processedUrl, originalVideoId, processedVideoId]);

  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => {
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      const pct = Math.max(5, Math.min(95, ((e.clientX - rect.left) / rect.width) * 100));
      setSplitPct(pct);
    };
    const onUp = () => setDragging(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [dragging]);

  const togglePlay = async () => {
    const p = procRef.current;
    const o = origRef.current;
    if (!p) return;
    if (p.paused) {
      if (o && !origError) {
        try {
          o.currentTime = p.currentTime;
        } catch {
          // Ignore seek clamp if metadata pending
        }
      }
      await Promise.allSettled([
        p.play(),
        o && !origError ? o.play() : Promise.resolve(),
      ]);
      setIsPlaying(true);
    } else {
      p.pause();
      o?.pause();
      setIsPlaying(false);
    }
  };

  const seekTo = (time: number) => {
    const p = procRef.current;
    const o = origRef.current;
    const clamped = Math.max(0, Math.min(duration || 0, time));
    if (p) p.currentTime = clamped;
    if (o && !origError) {
      try {
        o.currentTime = clamped;
      } catch {
        // Ignore if original stream shorter/unloaded
      }
    }
    setCurrentTime(clamped);
  };

  const toggleMute = () => {
    const p = procRef.current;
    if (!p) return;
    p.muted = !p.muted;
    setIsMuted(p.muted);
  };

  const handleFullscreen = () => {
    const el = stageRef.current;
    if (el && typeof el.requestFullscreen === "function") {
      el.requestFullscreen().catch(() => {});
    }
  };

  const handleProcessedError = (mediaCode?: number | null) => {
    const classified = classifyMediaError(mediaCode);
    logDiagnosticError("CompareVideoStage:processedMediaError", new Error(classified.userMessage), {
      mediaCode: classified.code,
      kind: classified.kind,
      videoId: processedVideoId || undefined,
    });
    if (processedVideoId && !procRecoveryAttempted) {
      const streamUrl = getVideoStreamUrl(processedVideoId);
      if (activeProcessedUrl !== streamUrl) {
        setProcRecoveryAttempted(true);
        setProcOverrideSrc(streamUrl);
        return;
      }
    }
    setProcErrorMsg(classified.userMessage);
    setProcError(true);
  };

  const handleOriginalError = (mediaCode?: number | null) => {
    const classified = classifyMediaError(mediaCode);
    logDiagnosticError("CompareVideoStage:originalMediaError", new Error(classified.userMessage), {
      mediaCode: classified.code,
      kind: classified.kind,
      videoId: originalVideoId || undefined,
    });
    if (originalVideoId && !origRecoveryAttempted) {
      const streamUrl = getVideoStreamUrl(originalVideoId);
      if (activeOriginalUrl !== streamUrl) {
        setOrigRecoveryAttempted(true);
        setOrigOverrideSrc(streamUrl);
        return;
      }
    }
    setOrigError(true);
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    setProcError(false);
    setOrigError(false);
    try {
      if (onRefreshUrls) {
        await onRefreshUrls();
      }
      if (processedVideoId) {
        setProcOverrideSrc(getVideoStreamUrl(processedVideoId, true));
      }
      if (originalVideoId) {
        setOrigOverrideSrc(getVideoStreamUrl(originalVideoId, true));
      }
    } catch (err) {
      logDiagnosticError("CompareVideoStage:refreshUrls", err);
      setProcErrorMsg("Video preview could not be refreshed. Check backend connection and try again.");
      setProcError(true);
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="space-y-3">
      <div
        ref={stageRef}
        className="relative aspect-video w-full overflow-hidden rounded-2xl border border-[#29231F] bg-[#070605] select-none"
      >
        {/* Base Layer: Processed Video */}
        {activeProcessedUrl && !procError ? (
          <video
            ref={procRef}
            key={`proc-${activeProcessedUrl}`}
            src={activeProcessedUrl}
            preload="metadata"
            playsInline
            onLoadedMetadata={(e) => {
              if (Number.isFinite(e.currentTarget.duration)) {
                setDuration(e.currentTarget.duration);
              }
              setProcError(false);
            }}
            onTimeUpdate={(e) => {
              setCurrentTime(e.currentTarget.currentTime);
            }}
            onEnded={() => {
              setIsPlaying(false);
              origRef.current?.pause();
            }}
            onError={(e) => handleProcessedError(e.currentTarget.error?.code ?? null)}
            className="h-full w-full bg-black object-contain"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-center text-xs text-[#A49B91]">
            <Film className="h-7 w-7 text-[#7D756C]" />
            <span>{procErrorMsg}</span>
            {(onRefreshUrls || processedVideoId) && (
              <Button variant="outline" size="sm" onClick={handleRefresh} disabled={refreshing}>
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
                Refresh Stream URL
              </Button>
            )}
          </div>
        )}

        {/* Clipped Overlay Layer: Original Video */}
        {activeOriginalUrl && !origError && !procError && (
          <div
            style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
            className="pointer-events-none absolute inset-0"
          >
            <video
              ref={origRef}
              key={`orig-${activeOriginalUrl}`}
              src={activeOriginalUrl}
              muted
              preload="metadata"
              playsInline
              onError={(e) => handleOriginalError(e.currentTarget.error?.code ?? null)}
              className="h-full w-full bg-black object-contain"
            />
          </div>
        )}

        {/* Top Corner Badges */}
        <span className="pointer-events-none absolute left-3.5 top-3.5 z-10 rounded border border-[#29231F] bg-[#0B0908]/85 px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-[#F2EEE8]">
          {origError ? "ORIGINAL UNAVAILABLE" : "ORIGINAL"}
        </span>
        <span className="pointer-events-none absolute right-3.5 top-3.5 z-10 rounded border border-[#29231F] bg-[#0B0908]/85 px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-[#F2EEE8]">
          PROCESSED
        </span>

        {/* Draggable Split Divider */}
        {!procError && originalUrl && !origError && (
          <div
            style={{ left: `${splitPct}%` }}
            onPointerDown={() => setDragging(true)}
            role="slider"
            tabIndex={0}
            aria-label="Comparison split position"
            aria-valuemin={5}
            aria-valuemax={95}
            aria-valuenow={Math.round(splitPct)}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") setSplitPct((v) => Math.max(5, v - 5));
              if (e.key === "ArrowRight") setSplitPct((v) => Math.min(95, v + 5));
            }}
            className="absolute inset-y-0 z-20 w-0.5 -translate-x-1/2 cursor-ew-resize bg-[#F2EEE8]/75"
          >
            <span className="absolute left-1/2 top-1/2 flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-[#F2EEE8] text-[#140E0A] shadow-lg">
              <MoveHorizontal className="h-3.5 w-3.5" />
            </span>
          </div>
        )}
      </div>

      {/* Synchronized Transport Controls matching Reference 4 */}
      {!procError && (
        <div className="flex items-center gap-3 pt-1">
          <button
            type="button"
            aria-label="Skip back 5 seconds"
            onClick={() => seekTo(currentTime - 5)}
            className="text-[#8C8277] transition-colors hover:text-[#F2EEE8]"
          >
            <SkipBack className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label={isPlaying ? "Pause comparison playback" : "Play comparison playback"}
            onClick={togglePlay}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F2EEE8] text-[#140E0A] transition-transform hover:scale-105"
          >
            {isPlaying ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="ml-0.5 h-4 w-4 fill-current" />
            )}
          </button>
          <button
            type="button"
            aria-label="Skip forward 5 seconds"
            onClick={() => seekTo(currentTime + 5)}
            className="text-[#8C8277] transition-colors hover:text-[#F2EEE8]"
          >
            <SkipForward className="h-4 w-4" />
          </button>

          <span className="min-w-[78px] font-mono text-xs text-[#A49B91]">
            {formatDuration(currentTime)}{" "}
            <span className="text-[#6E665E]">/ {formatDuration(duration)}</span>
          </span>

          <input
            type="range"
            aria-label="Seek synchronized preview"
            min={0}
            max={Math.max(0.1, duration || 0.1)}
            step={0.05}
            value={Math.min(currentTime, duration || currentTime)}
            onChange={(e) => seekTo(Number(e.target.value))}
            className="h-1 flex-1 cursor-pointer appearance-none rounded-full bg-[#29231F] accent-[#FF8847]"
          />

          <button
            type="button"
            aria-label={isMuted ? "Unmute audio" : "Mute audio"}
            onClick={toggleMute}
            className="text-[#8C8277] transition-colors hover:text-[#F2EEE8]"
          >
            {isMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>

          <button
            type="button"
            aria-label="Fullscreen comparison"
            onClick={handleFullscreen}
            className="text-[#8C8277] transition-colors hover:text-[#F2EEE8]"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}

export function PreviewPage({ handlers }: { handlers?: PreviewActionHandlers }) {
  const { clearVideoWorkspace } = useClearVideoWorkspace();
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [viewTab, setViewTab] = useState<"compare" | "processed" | "original">("compare");

  const {
    sourceVideo,
    processedVideo,
    brollTargetVideo,
    brollOutputVideo,
    uploadProgress,
    processingStatus,
    brollComposeStatus,
    videoDeleting,
    videoDeleteError,
    setVideoDeletingState,
  } = useAppStore();

  const activeProcessed = brollOutputVideo ?? processedVideo;
  const activeOriginal = sourceVideo ?? brollTargetVideo;
  const primaryDisplay = activeProcessed ?? activeOriginal;

  const isBusy =
    uploadProgress !== null ||
    processingStatus === "queued" ||
    processingStatus === "processing" ||
    brollComposeStatus === "queued" ||
    brollComposeStatus === "processing";

  const handleConfirmClear = async () => {
    try {
      if (handlers?.onClearVideo) {
        await handlers.onClearVideo();
      } else {
        await clearVideoWorkspace();
      }
      setClearConfirmOpen(false);
    } catch (err) {
      const msg = toUserErrorMessage(err, "previewClearVideo");
      if (!useAppStore.getState().videoDeleteError) {
        setVideoDeletingState({ videoDeleteError: msg });
      }
    }
  };

  const handleDownload = async () => {
    if (!activeProcessed || !handlers) return;
    setDownloadError(null);
    setDownloading(true);
    try {
      await handlers.onDownloadVideo(activeProcessed.videoId);
    } catch (err) {
      setDownloadError(toUserErrorMessage(err, "previewDownload"));
    } finally {
      setDownloading(false);
    }
  };

  // Empty Workspace State when neither original nor processed exists
  if (!primaryDisplay) {
    return (
      <div className="space-y-6">
        <div className="border-b border-[#211C18] pb-4">
          <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#8C8277]">
            PREVIEW · FINAL CUT
          </div>
          <h1 className="mt-1 font-editorial text-4xl text-[#F2EEE8]">No Video Selected</h1>
        </div>

        <div className="rounded-2xl border border-dashed border-[#332B25] bg-[#12100E] px-6 py-14 text-center">
          <Film className="mx-auto mb-3 h-10 w-10 text-[#6E665E]" />
          <h2 className="font-editorial text-2xl text-[#F2EEE8]">No Processed Video Available</h2>
          <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[#A49B91]">
            Open the Video Editor or AI B-roll workspace to upload and process a video first.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link to="/editor">
              <Button variant="primary">Open Video Editor</Button>
            </Link>
            <Link to="/broll">
              <Button variant="outline">Open AI B-roll</Button>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const effectiveTab =
    activeProcessed && activeOriginal
      ? viewTab
      : activeProcessed
        ? "processed"
        : "original";

  return (
    <div className="space-y-6 pb-6">
      {/* Header matching Reference 4 */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#211C18] pb-4">
        <div className="min-w-0">
          <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#8C8277]">
            PREVIEW · FINAL CUT
          </div>
          <h1 className="mt-1 truncate font-editorial text-4xl text-[#F2EEE8] sm:text-5xl">
            {primaryDisplay.filename.replace(/\.[^.]+$/, "")}
          </h1>
        </div>

        {/* Compare / Processed / Original Switcher */}
        <div className="inline-flex rounded-full border border-[#29231F] bg-[#12100E] p-1">
          {activeProcessed && activeOriginal && (
            <button
              type="button"
              onClick={() => setViewTab("compare")}
              className={cn(
                "rounded-full px-3.5 py-1 text-xs font-medium transition-colors",
                effectiveTab === "compare"
                  ? "bg-[#F2EEE8] text-[#140E0A]"
                  : "text-[#A49B91] hover:text-[#F2EEE8]"
              )}
            >
              Compare
            </button>
          )}
          {activeProcessed && (
            <button
              type="button"
              onClick={() => setViewTab("processed")}
              className={cn(
                "rounded-full px-3.5 py-1 text-xs font-medium transition-colors",
                effectiveTab === "processed"
                  ? "bg-[#F2EEE8] text-[#140E0A]"
                  : "text-[#A49B91] hover:text-[#F2EEE8]"
              )}
            >
              Processed
            </button>
          )}
          {activeOriginal && (
            <button
              type="button"
              onClick={() => setViewTab("original")}
              className={cn(
                "rounded-full px-3.5 py-1 text-xs font-medium transition-colors",
                effectiveTab === "original"
                  ? "bg-[#F2EEE8] text-[#140E0A]"
                  : "text-[#A49B91] hover:text-[#F2EEE8]"
              )}
            >
              Original
            </button>
          )}
        </div>
      </div>

      {brollOutputVideo && (
        <StatusBanner
          variant="success"
          title="Video Generated Successfully!"
          description="Your selected mixed-media sequence and B-roll assets have been rendered into the final video."
        />
      )}

      {!activeProcessed && (
        <StatusBanner
          variant="info"
          title="No Processed Video Available"
          description="You are currently viewing the uploaded source video. Process it in Video Editor or compose B-roll before downloading."
        />
      )}

      {downloadError && <StatusBanner variant="error" title={GENERIC_ERROR_MESSAGE} />}

      {/* Main Video Review Stage */}
      {effectiveTab === "compare" && activeOriginal && activeProcessed ? (
        <CompareVideoStage
          originalUrl={activeOriginal.previewUrl}
          processedUrl={activeProcessed.previewUrl}
          originalVideoId={activeOriginal.videoId}
          processedVideoId={activeProcessed.videoId}
          onRefreshUrls={handlers?.onRefreshPreviewUrls}
        />
      ) : effectiveTab === "processed" && activeProcessed ? (
        <VideoPlayer
          src={activeProcessed.previewUrl}
          videoId={activeProcessed.videoId}
          badgeLabel="PROCESSED"
          showTransportBar
          onRefreshUrl={handlers?.onRefreshPreviewUrls}
        />
      ) : (
        <VideoPlayer
          src={activeOriginal?.previewUrl ?? null}
          videoId={activeOriginal?.videoId ?? null}
          badgeLabel="ORIGINAL"
          showTransportBar
          onRefreshUrl={handlers?.onRefreshPreviewUrls}
        />
      )}

      {/* Bottom Metadata + Export Actions Bar matching Reference 4 */}
      <div className="flex flex-col gap-5 border-t border-[#211C18] pt-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="grid grid-cols-2 gap-x-8 gap-y-3 sm:grid-cols-5">
          <div className="min-w-0">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#7D756C]">
              FILE
            </div>
            <div className="mt-1 truncate text-xs font-medium text-[#F2EEE8]">
              {primaryDisplay.downloadFilename || primaryDisplay.filename}
            </div>
          </div>

          <div>
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#7D756C]">
              LENGTH
            </div>
            <div className="mt-1 font-mono text-xs text-[#F2EEE8]">
              {primaryDisplay.metadata ? formatDuration(primaryDisplay.metadata.duration) : "--:--"}
            </div>
          </div>

          <div>
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#7D756C]">
              RESOLUTION
            </div>
            <div className="mt-1 font-mono text-xs text-[#F2EEE8]">
              {primaryDisplay.metadata
                ? `${primaryDisplay.metadata.width}×${primaryDisplay.metadata.height}`
                : "Auto"}
            </div>
          </div>

          <div>
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#7D756C]">
              FRAME RATE
            </div>
            <div className="mt-1 font-mono text-xs text-[#F2EEE8]">
              {primaryDisplay.metadata ? `${primaryDisplay.metadata.fps} fps` : "--"}
            </div>
          </div>

          <div>
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#7D756C]">
              FORMAT
            </div>
            <div className="mt-1 font-mono text-xs text-[#F2EEE8]">MP4 · H.264</div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {activeProcessed ? (
            <Button
              variant="primary"
              size="lg"
              disabled={downloading || videoDeleting}
              onClick={handleDownload}
            >
              <Download className="h-4 w-4" />
              {downloading ? "Generating URL..." : "Download Video"}
            </Button>
          ) : (
            <Link to="/editor">
              <Button variant="primary" size="lg">
                Open Video Editor
              </Button>
            </Link>
          )}

          <Button
            variant="outline"
            size="md"
            disabled={isBusy || videoDeleting || downloading}
            onClick={() => {
              setVideoDeletingState({ videoDeleteError: null });
              setClearConfirmOpen(true);
            }}
          >
            <Trash2 className="h-4 w-4" />
            {videoDeleting ? "Deleting..." : "Clear Video"}
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={clearConfirmOpen}
        confirming={videoDeleting}
        errorMessage={videoDeleteError}
        onCancel={() => {
          setVideoDeletingState({ videoDeleteError: null });
          setClearConfirmOpen(false);
        }}
        onConfirm={handleConfirmClear}
      />
    </div>
  );
}
