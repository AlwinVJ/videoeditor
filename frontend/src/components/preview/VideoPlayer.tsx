import { useState } from "react";
import { RefreshCw, VideoOff } from "lucide-react";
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
  emptyMessage = "No video available.",
  onRefreshUrl,
}: VideoPlayerProps) {
  const [hasError, setHasError] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const labelColor =
    accent === "violet"
      ? "text-[#a78bfa]"
      : accent === "emerald"
        ? "text-[#34d399]"
        : "text-[#9ca3af]";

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
        <div className="overflow-hidden rounded-xl border border-[#22263a] bg-[#090b10]">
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
        <div className="flex aspect-video flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#282d44] bg-[#10121c] p-4 text-center">
          <VideoOff className="h-6 w-6 text-[#9ca3af]" />
          <p className="text-xs text-[#9ca3af]">
            Video stream could not load or presigned URL expired.
          </p>
          {onRefreshUrl && (
            <Button variant="outline" size="sm" onClick={handleRefresh} disabled={isRefreshing}>
              <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
              Refresh Stream URL
            </Button>
          )}
        </div>
      ) : (
        <div className="flex aspect-video items-center justify-center rounded-xl border border-dashed border-[#282d44] bg-[#10121c] p-4 text-center text-xs text-[#6b7280]">
          {emptyMessage}
        </div>
      )}
    </div>
  );
}
