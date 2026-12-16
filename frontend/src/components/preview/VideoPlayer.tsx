import { useEffect, useRef, useState } from "react";
import {
  Maximize2,
  Pause,
  Play,
  RefreshCw,
  SkipBack,
  SkipForward,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Button } from "@/components/common/Button";
import { classifyMediaError, getVideoStreamUrl } from "@/services/videoService";
import { logDiagnosticError } from "@/utils/errors";
import { formatDuration } from "@/utils/format";

interface VideoPlayerProps {
  src: string | null;
  videoId?: string | null;
  label?: string;
  badgeLabel?: string;
  accent?: "muted" | "coral" | "violet" | "emerald";
  emptyMessage?: string;
  showTransportBar?: boolean;
  filename?: string;
  metadataLine?: string;
  onRefreshUrl?: () => Promise<void>;
}

export function VideoPlayer({
  src,
  videoId,
  label,
  badgeLabel,
  accent = "muted",
  emptyMessage = "Upload a video to start previewing.",
  showTransportBar = false,
  filename,
  metadataLine,
  onRefreshUrl,
}: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [hasError, setHasError] = useState(false);
  const [errorMessage, setErrorMessage] = useState(
    "Video preview is currently unavailable. Try refreshing the video link."
  );
  const [overrideSrc, setOverrideSrc] = useState<string | null>(null);
  const [recoveryAttempts, setRecoveryAttempts] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const activeSrc = overrideSrc ?? src;

  // Reset error & playback state automatically when source video or external URL changes
  useEffect(() => {
    setHasError(false);
    setErrorMessage("Video preview is currently unavailable. Try refreshing the video link.");
    setOverrideSrc(null);
    setRecoveryAttempts(0);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
  }, [src, videoId]);

  const labelColor =
    accent === "coral" || accent === "violet"
      ? "text-[#FF8847]"
      : accent === "emerald"
        ? "text-[#34D399]"
        : "text-[#A49B91]";

  const handleVideoError = async (mediaCode?: number | null) => {
    const classified = classifyMediaError(mediaCode);
    logDiagnosticError("VideoPlayer:mediaError", new Error(classified.userMessage), {
      mediaCode: classified.code,
      kind: classified.kind,
      videoId: videoId || undefined,
      attempt: recoveryAttempts,
    });

    // Bounded automatic fallback: switch once from external/stale URL to backend HTTP Range /stream
    if (videoId && recoveryAttempts === 0) {
      const streamFallback = getVideoStreamUrl(videoId);
      if (activeSrc !== streamFallback) {
        setRecoveryAttempts(1);
        setHasError(false);
        setOverrideSrc(streamFallback);
        return;
      }
    }

    // Second bounded recovery: ask parent to verify & refresh signed preview URL once
    if (onRefreshUrl && recoveryAttempts < 2) {
      setRecoveryAttempts((prev) => prev + 1);
      setIsRefreshing(true);
      try {
        await onRefreshUrl();
        if (videoId) {
          setOverrideSrc(getVideoStreamUrl(videoId, true));
        }
        setHasError(false);
        return;
      } catch (err) {
        logDiagnosticError("VideoPlayer:autoRefreshFailed", err);
      } finally {
        setIsRefreshing(false);
      }
    }

    setErrorMessage(classified.userMessage);
    setHasError(true);
  };

  const handleRefresh = async () => {
    setIsRefreshing(true);
    setHasError(false);
    try {
      if (onRefreshUrl) {
        await onRefreshUrl();
      }
      if (videoId) {
        setOverrideSrc(getVideoStreamUrl(videoId, true));
      } else {
        setOverrideSrc(null);
      }
    } catch (err) {
      logDiagnosticError("VideoPlayer:refreshUrl", err);
      setErrorMessage("Video preview could not be refreshed. Check backend connection and try again.");
      setHasError(true);
    } finally {
      setIsRefreshing(false);
    }
  };

  const togglePlay = async () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      try {
        await vid.play();
      } catch {
        // Ignore browser autoplay interruption
      }
    } else {
      vid.pause();
    }
  };

  const skipBy = (delta: number) => {
    const vid = videoRef.current;
    if (!vid) return;
    const next = Math.max(0, Math.min(vid.duration || duration || 0, vid.currentTime + delta));
    vid.currentTime = next;
    setCurrentTime(next);
  };

  const toggleMute = () => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.muted = !vid.muted;
    setIsMuted(vid.muted);
  };

  const handleFullscreen = () => {
    const target = frameRef.current ?? videoRef.current;
    if (!target || typeof target.requestFullscreen !== "function") return;
    target.requestFullscreen().catch(() => {});
  };

  return (
    <div className="space-y-3">
      {label && (
        <div className={`font-mono text-[11px] uppercase tracking-wider ${labelColor}`}>
          {label}
        </div>
      )}

      {activeSrc && !hasError ? (
        <div
          ref={frameRef}
          className="relative overflow-hidden rounded-xl border border-[#29231F] bg-[#070605]"
        >
          {badgeLabel && (
            <span className="pointer-events-none absolute left-3 top-3 z-10 rounded border border-[#29231F] bg-[#0B0908]/85 px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-[#F2EEE8]">
              {badgeLabel}
            </span>
          )}
          <video
            ref={videoRef}
            key={activeSrc}
            src={activeSrc}
            controls={!showTransportBar}
            preload="metadata"
            playsInline
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onEnded={() => setIsPlaying(false)}
            onLoadedMetadata={(e) => {
              const vid = e.currentTarget;
              if (Number.isFinite(vid.duration)) setDuration(vid.duration);
              setHasError(false);
            }}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onError={(e) => {
              void handleVideoError(e.currentTarget.error?.code ?? null);
            }}
            className="aspect-video w-full bg-black object-contain"
          />
        </div>
      ) : hasError ? (
        <div className="flex aspect-video flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed border-[#332B25] bg-[#12100E] p-6 text-center">
          <VideoOff className="h-7 w-7 text-[#A49B91]" />
          <p className="max-w-xs text-xs text-[#A49B91]">{errorMessage}</p>
          {(onRefreshUrl || videoId) && (
            <Button variant="outline" size="sm" onClick={handleRefresh} disabled={isRefreshing}>
              <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
              Refresh Stream URL
            </Button>
          )}
        </div>
      ) : (
        <div className="flex aspect-video flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#332B25] bg-[#12100E] p-6 text-center">
          <Video className="h-7 w-7 text-[#6E665E]" />
          <span className="text-xs text-[#8C8277]">{emptyMessage}</span>
        </div>
      )}

      {(filename || metadataLine) && (
        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-[#8C8277]">
          <span className="truncate text-[#A49B91]">{filename}</span>
          {metadataLine && <span>{metadataLine}</span>}
        </div>
      )}

      {showTransportBar && activeSrc && !hasError && (
        <div className="flex items-center gap-3 pt-1">
          <button
            type="button"
            aria-label="Skip back 5 seconds"
            onClick={() => skipBy(-5)}
            className="text-[#8C8277] transition-colors hover:text-[#F2EEE8]"
          >
            <SkipBack className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label={isPlaying ? "Pause video" : "Play video"}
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
            onClick={() => skipBy(5)}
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
            aria-label="Seek video timeline"
            min={0}
            max={Math.max(0.1, duration || 0.1)}
            step={0.05}
            value={Math.min(currentTime, duration || currentTime)}
            onChange={(e) => {
              const t = Number(e.target.value);
              if (videoRef.current) videoRef.current.currentTime = t;
              setCurrentTime(t);
            }}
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
            aria-label="Fullscreen preview"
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
