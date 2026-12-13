import { memo, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Film,
  Image as ImageIcon,
  Play,
  Plus,
  User,
} from "lucide-react";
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
  onAddToSequence?: (clip: StockClip) => void;
  onUseAsIntro?: (clip: StockClip) => void;
  onUseAsOutro?: (clip: StockClip) => void;
}

export const StockClipCard = memo(function StockClipCard({
  clip,
  index,
  isSelected,
  totalVideoDuration,
  onToggleSelect,
  onAddToSequence,
  onUseAsIntro,
  onUseAsOutro,
}: StockClipCardProps) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const placement = clip.suggested_placement;
  const isManual = clip.source_type === "manual";
  const isImage = clip.media_type === "image";

  const color = placement ? getSegmentColor(placement.segment_index) : getSegmentColor(index);
  const timelinePct =
    placement && totalVideoDuration > 0
      ? calculateTimelinePercentages(placement.start, placement.end, totalVideoDuration)
      : null;

  return (
    <div
      className={`flex flex-col justify-between overflow-hidden rounded-xl border transition-all ${
        isSelected
          ? "border-[#6D4AFF] bg-[#6D4AFF]/10 shadow-[0_0_0_1px_rgba(109,74,255,0.4)]"
          : "border-[#222436] bg-[#0E0F17] hover:border-[#393D5C]"
      }`}
    >
      <div>
        {/* Thumbnail Header */}
        {clip.thumbnail_url && (
          <div className="relative h-32 w-full overflow-hidden bg-[#14151F]">
            <img
              src={clip.thumbnail_url}
              alt={clip.keyword || (isImage ? "Stock image thumbnail" : "Stock footage thumbnail")}
              loading="lazy"
              className="h-full w-full object-cover"
            />
            <span className="absolute left-2 top-2 flex items-center gap-1 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[10px] font-medium text-white">
              {isImage ? (
                <ImageIcon className="h-2.5 w-2.5 text-[#34D399]" />
              ) : (
                <Film className="h-2.5 w-2.5 text-[#9B82FF]" />
              )}
              {clip.resolution || (isImage ? "Image" : "HD")}
            </span>
            <span className="absolute bottom-2 right-2 rounded bg-black/80 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-white">
              {isImage
                ? clip.orientation || "Image"
                : clip.duration_formatted || formatDuration(clip.duration)}
            </span>
            {isSelected && (
              <span
                aria-label="Selected clip"
                className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-[#6D4AFF] text-white shadow"
              >
                <Check className="h-3 w-3 stroke-[3]" />
              </span>
            )}
          </div>
        )}

        <div className="space-y-2 p-3">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span
              className={`truncate text-xs font-semibold ${
                isManual ? "text-[#67E8F9]" : "text-[#C4B5FD]"
              }`}
            >
              #{index + 1} {clip.keyword}
            </span>
            <div className="flex items-center gap-1">
              <Badge variant={isImage ? "emerald" : "neutral"}>
                {isImage ? "IMAGE" : "VIDEO"}
              </Badge>
              <Badge variant={isManual ? "cyan" : "violet"}>
                {isManual ? "MANUAL" : "AI"}
              </Badge>
            </div>
          </div>

          <div className="flex items-center gap-1 text-[11px] text-[#7A7F99]">
            <User className="h-3 w-3 shrink-0" />
            <span className="truncate">
              {clip.attribution || (clip.user ? `Pixabay • ${clip.user}` : "Pixabay")} • #{clip.id}
            </span>
          </div>

          {placement && timelinePct ? (
            <div className="rounded-lg border border-[#202338] bg-[#14151F] p-2">
              <div className="mb-1 flex items-center justify-between text-[10px]">
                <span className="flex items-center gap-1 font-semibold" style={{ color: color.light }}>
                  <Clock className="h-3 w-3" />
                  Placement
                </span>
                <span className="font-mono text-white">
                  {formatDuration(placement.start)} - {formatDuration(placement.end)}
                </span>
              </div>
              <div className="relative mb-1 h-1.5 w-full overflow-hidden rounded bg-[#1B1D2E]">
                <div
                  style={{
                    left: `${timelinePct.leftPct}%`,
                    width: `${timelinePct.widthPct}%`,
                    backgroundColor: color.primary,
                  }}
                  className="absolute top-0 h-full rounded"
                />
              </div>
              <div className="line-clamp-1 text-[10px] italic text-[#8D91A5]">
                &ldquo;{placement.text}&rdquo;
              </div>
            </div>
          ) : (
            <div className="truncate text-[11px] text-[#7A7F99]" title={clip.tags}>
              {clip.tags || "Add to Mixed-Media Sequence or Cutaways below"}
            </div>
          )}
        </div>
      </div>

      <div className="space-y-2 px-3 pb-3">
        {clip.preview_url && (
          <div>
            <button
              type="button"
              onClick={() => setPreviewOpen((v) => !v)}
              className="flex w-full items-center justify-between rounded-lg border border-[#23263B] bg-[#14151F] px-2.5 py-1.5 text-[11px] font-medium text-[#D1D5DB] hover:border-[#393D5C]"
            >
              <span className="flex items-center gap-1.5">
                {isImage ? (
                  <ImageIcon className="h-3 w-3 text-[#34D399]" />
                ) : (
                  <Play className="h-3 w-3 text-[#9B82FF]" />
                )}
                {isImage ? "Preview Image" : "Preview Clip"}
              </span>
              {previewOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            </button>
            {previewOpen &&
              (isImage ? (
                <img
                  src={clip.preview_url}
                  alt={clip.keyword || "Stock image preview"}
                  onError={(e) => {
                    if (clip.thumbnail_url && e.currentTarget.src !== clip.thumbnail_url) {
                      e.currentTarget.src = clip.thumbnail_url;
                    }
                  }}
                  className="mt-2 max-h-48 w-full rounded-lg border border-[#222436] bg-black object-contain"
                />
              ) : (
                <video
                  src={clip.preview_url}
                  controls
                  preload="metadata"
                  className="mt-2 aspect-video w-full rounded-lg border border-[#222436] bg-black"
                />
              ))}
          </div>
        )}

        <div className="flex gap-1.5">
          <Button
            variant={isSelected ? "primary" : "secondary"}
            size="sm"
            className="flex-1"
            onClick={() => onToggleSelect(clip)}
          >
            {isSelected && <Check className="h-3.5 w-3.5" />}
            {isSelected ? "Selected for B-roll" : "Select Clip"}
          </Button>
          {onAddToSequence && (
            <Button
              variant="outline"
              size="sm"
              title="Add to Mixed-Media Sequence"
              onClick={() => onAddToSequence(clip)}
            >
              <Plus className="h-3.5 w-3.5 text-[#34D399]" />
              Sequence
            </Button>
          )}
        </div>

        {isImage && (onUseAsIntro || onUseAsOutro) && (
          <div className="grid grid-cols-2 gap-1.5">
            {onUseAsIntro && (
              <Button
                variant="ghost"
                size="sm"
                className="border border-[#23263B] text-[11px]"
                onClick={() => onUseAsIntro(clip)}
              >
                Use as Intro
              </Button>
            )}
            {onUseAsOutro && (
              <Button
                variant="ghost"
                size="sm"
                className="border border-[#23263B] text-[11px]"
                onClick={() => onUseAsOutro(clip)}
              >
                Use as Outro
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
});
