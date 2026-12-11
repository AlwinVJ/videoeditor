import { useEffect, useState } from "react";
import { RefreshCw, Video, VideoOff } from "lucide-react";
import { Button } from "@/components/common/Button";

interface VideoPlayerProps {
  src: string | null;
  label?: string;
  accent?: "muted" | "violet" | "emerald";
  emptyMessage?: string;
  onRefreshUrl?: () => Promise<void>;
}

export function VideoPlayer({
  src,
  label,
  accent = "muted",
  emptyMessage = "Upload a video to start previewing.",
  onRefreshUrl,
}: VideoPlayerProps) {
  const [hasError, setHasError] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Reset error state automatically when URL changes
  useEffect(() => {
    setHasError(false);
  }, [src]);

  const labelColor =
    accent === "violet"
      ? "text-[#9B82FF]"
      : accent === "emerald"
        ? "text-[#10B981]"
        : "text-[#8D91A5]";

  const handleRefresh = async () => {
    if (!onRefreshUrl) return;
    setIsRefreshing(true);
    setHasError(false);
    try {
      await onRefreshUrl();
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div className="space-y-2">
      {label && <div className={`text-xs font-semibold ${labelColor}`}>{label}</div>}
      {src && !hasError ? (
        <div className="overflow-hidden rounded-xl border border-[#222436] bg-[#090A0F]">
          <video
            key={src}
            src={src}
            controls
            preload="metadata"
            playsInline
            onError={() => setHasError(true)}
            className="aspect-video w-full bg-black object-contain"
          />
        </div>
      ) : hasError ? (
        <div className="flex aspect-video flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed border-[#2B2E45] bg-[#0E0F17] p-6 text-center">
          <VideoOff className="h-7 w-7 text-[#8D91A5]" />
          <p className="max-w-xs text-xs text-[#8D91A5]">
            Video stream could not load or the short-lived Backblaze B2 URL expired.
          </p>
          {onRefreshUrl && (
            <Button variant="outline" size="sm" onClick={handleRefresh} disabled={isRefreshing}>
              <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
              Refresh Stream URL
            </Button>
          )}
        </div>
      ) : (
        <div className="flex aspect-video flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#2B2E45] bg-[#0E0F17] p-6 text-center">
          <Video className="h-7 w-7 text-[#4B506B]" />
          <span className="text-xs text-[#7A7F99]">{emptyMessage}</span>
        </div>
      )}
    </div>
  );
}
