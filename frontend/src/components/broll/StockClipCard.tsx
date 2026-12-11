import { useState } from "react";
import { Check, ChevronDown, ChevronUp, Clock, Play, User } from "lucide-react";
import { Badge } from "@/components/common/Badge";
import { Button } from "@/components/common/Button";
import type { StockClip } from "@/types/api";
import {
  calculateTimelinePercentages,
  formatDuration,
  getSegmentColor,
} from "@/utils/format";

interface StockClipCardProps {
  clip: StockClip;
  index: number;
  isSelected: boolean;
  totalVideoDuration: number;
  onToggleSelect: (clip: StockClip) => void;
}

export function StockClipCard({
  clip,
  index,
  isSelected,
  totalVideoDuration,
  onToggleSelect,
}: StockClipCardProps) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const placement = clip.suggested_placement;
  const isManual = clip.source_type === "manual";

  const color = placement ? getSegmentColor(placement.segment_index) : getSegmentColor(index);
  const timelinePct =
    placement && totalVideoDuration > 0
      ? calculateTimelinePercentages(placement.start, placement.end, totalVideoDuration)
      : null;

  return (
    <div
      className={`flex flex-col justify-between rounded-xl border p-3.5 transition-colors ${
        isSelected
          ? "border-[#10b981] bg-[#10b981]/5"
          : "border-[#22263a] bg-[#0d0f17] hover:border-[#323856]"
      }`}
    >
      <div className="space-y-2.5">
        {clip.thumbnail_url && (
          <div className="relative h-40 w-full overflow-hidden rounded-lg bg-[#161825]">
            <img
              src={clip.thumbnail_url}
              alt={clip.keyword || "Stock footage thumbnail"}
              loading="lazy"
              className="h-full w-full object-cover"
            />
            <span className="absolute left-2 top-2 rounded bg-black/75 px-2 py-0.5 font-mono text-[10px] font-semibold text-white">
              {clip.resolution || "HD"}
            </span>
            <span className="absolute bottom-2 right-2 rounded bg-black/75 px-2 py-0.5 font-mono text-[10px] font-semibold text-white">
              {clip.duration_formatted || formatDuration(clip.duration)}
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`text-xs font-semibold ${isManual ? "text-[#67e8f9]" : "text-[#a78bfa]"}`}
            >
              #{index + 1} {clip.keyword}
            </span>
            <Badge variant={isManual ? "cyan" : "violet"}>
              {isManual ? "MANUAL" : "AI SUGGESTED"}
            </Badge>
          </div>
          {isSelected && <Badge variant="emerald">SELECTED</Badge>}
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-[#6b7280]">
          <User className="h-3 w-3" />
          <span>
            {clip.user || "Pixabay"} • Video #{clip.id}
          </span>
        </div>

        {clip.tags && (
          <div className="truncate text-xs text-[#8b90a7]" title={clip.tags}>
            {clip.tags}
          </div>
        )}

        {placement && timelinePct ? (
          <div className="rounded-lg border border-[#1a1d2e] bg-[#12141f] p-2.5">
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-1 font-semibold" style={{ color: color.light }}>
                <Clock className="h-3 w-3" />
                Suggested Placement
              </span>
              <span className="font-mono font-semibold text-white">
                {formatDuration(placement.start)} - {formatDuration(placement.end)} (
                {placement.duration.toFixed(1)}s)
              </span>
            </div>
            <div className="relative mb-1 h-2 w-full overflow-hidden rounded bg-[#161825]">
              <div
                style={{
                  left: `${timelinePct.leftPct}%`,
                  width: `${timelinePct.widthPct}%`,
                  backgroundColor: color.primary,
                }}
                className="absolute top-0 h-full rounded"
              />
            </div>
            <div className="line-clamp-2 text-[11px] italic text-[#9ca3af]">
              &ldquo;{placement.text}&rdquo;
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 rounded-lg border border-dashed border-[#23273c] bg-[#10121c] px-2.5 py-2 text-[11px] text-[#8b90a7]">
            <Clock className="h-3.5 w-3.5 shrink-0 text-[#6b7280]" />
            <span>
              {isManual
                ? "Custom placement on B-roll timeline (editable in Step 5)"
                : "No direct transcript timestamp match"}
            </span>
          </div>
        )}
      </div>

      <div className="mt-3 space-y-2">
        {clip.preview_url && (
          <div>
            <button
              type="button"
              onClick={() => setPreviewOpen((v) => !v)}
              className="flex w-full items-center justify-between rounded-lg border border-[#23273e] bg-[#141622] px-3 py-1.5 text-xs font-medium text-[#d1d5db] hover:border-[#343b5c]"
            >
              <span className="flex items-center gap-1.5">
                <Play className="h-3 w-3 text-[#a78bfa]" />
                Preview Clip #{clip.id}
              </span>
              {previewOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
            {previewOpen && (
              <video
                src={clip.preview_url}
                controls
                preload="metadata"
                className="mt-2 aspect-video w-full rounded-lg border border-[#22263a] bg-black"
              />
            )}
          </div>
        )}

        <Button
          variant={isSelected ? "emerald" : "secondary"}
          size="sm"
          className="w-full"
          onClick={() => onToggleSelect(clip)}
        >
          {isSelected && <Check className="h-3.5 w-3.5" />}
          {isSelected ? "Selected for B-roll" : "Select Clip"}
        </Button>
      </div>
    </div>
  );
}
