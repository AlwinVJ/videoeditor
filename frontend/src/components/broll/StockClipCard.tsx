import { memo, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Film,
  Image as ImageIcon,
  Play,
  Plus,
} from "lucide-react";
import { Button } from "@/components/common/Button";
import type { StockClip } from "@/types/api";
import { calculateTimelinePercentages, formatDuration } from "@/utils/format";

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

  const timelinePct =
    placement && totalVideoDuration > 0
      ? calculateTimelinePercentages(placement.start, placement.end, totalVideoDuration)
      : null;

  return (
    <div
      className={`group flex flex-col justify-between overflow-hidden rounded-xl border transition-colors ${
        isSelected
          ? "border-[#FF8847] bg-[#1B1511]"
          : "border-[#241F1B] bg-[#12100E] hover:border-[#3A312B]"
      }`}
    >
      <div>
        {clip.thumbnail_url && (
          <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#181411]">
            <img
              src={clip.thumbnail_url}
              alt={clip.keyword || (isImage ? "Stock image thumbnail" : "Stock footage thumbnail")}
              loading="lazy"
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
            />

            <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded bg-[#0B0908]/80 px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase text-[#F2EEE8]">
              {isImage ? (
                <>
                  <ImageIcon className="h-2.5 w-2.5 text-[#FACC15]" />
                  IMAGE
                </>
              ) : (
                <>
                  <Film className="h-2.5 w-2.5 text-[#38BDF8]" />
                  {clip.duration_formatted || formatDuration(clip.duration)}
                </>
              )}
            </span>

            {isSelected && (
              <span
                aria-label="Selected clip"
                className="absolute right-2.5 top-2.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#FF8847] text-[#140E0A] shadow"
              >
                <Check className="h-3 w-3 stroke-[3]" />
              </span>
            )}

            {onAddToSequence && (
              <button
                type="button"
                title="Add to Mixed-Media Sequence"
                aria-label="Add to Mixed-Media Sequence"
                onClick={() => onAddToSequence(clip)}
                className="absolute bottom-2.5 right-2.5 flex h-8 w-8 items-center justify-center rounded-full bg-[#FF8847] text-[#140E0A] shadow-lg transition-transform hover:scale-105 hover:bg-[#F57632]"
              >
                <Plus className="h-4 w-4 stroke-[2.5]" />
              </button>
            )}
          </div>
        )}

        <div className="space-y-1.5 px-3 pt-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-xs font-medium text-[#F2EEE8]">
              {clip.keyword || `#${index + 1}`}
            </span>
            <span className="font-mono text-[10px] uppercase tracking-wider text-[#8C8277]">
              {isManual ? "Manual" : "AI"}
            </span>
          </div>

          <div className="truncate text-[11px] text-[#8C8277]" title={clip.tags}>
            {clip.attribution || (clip.user ? `Pixabay · ${clip.user}` : "Pixabay")}
            {clip.resolution ? ` · ${clip.resolution}` : ""}
          </div>

          {placement && timelinePct && (
            <div className="rounded-lg border border-[#241F1B] bg-[#0E0C0A] p-2">
              <div className="mb-1 flex items-center justify-between font-mono text-[10px] text-[#A49B91]">
                <span>Match</span>
                <span>
                  {formatDuration(placement.start)} – {formatDuration(placement.end)}
                </span>
              </div>
              <div className="relative h-1 w-full overflow-hidden rounded-full bg-[#241F1B]">
                <div
                  style={{
                    left: `${timelinePct.leftPct}%`,
                    width: `${timelinePct.widthPct}%`,
                  }}
                  className="absolute top-0 h-full rounded-full bg-[#FF8847]"
                />
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="space-y-2 p-3 pt-2.5">
        {clip.preview_url && (
          <div>
            <button
              type="button"
              onClick={() => setPreviewOpen((v) => !v)}
              className="flex w-full items-center justify-between rounded-lg border border-[#241F1B] bg-[#161310] px-2.5 py-1.5 text-[11px] font-medium text-[#A49B91] transition-colors hover:border-[#3A312B] hover:text-[#F2EEE8]"
            >
              <span className="flex items-center gap-1.5">
                {isImage ? (
                  <ImageIcon className="h-3 w-3 text-[#FACC15]" />
                ) : (
                  <Play className="h-3 w-3 text-[#FF8847]" />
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
                  className="mt-2 max-h-44 w-full rounded-lg border border-[#241F1B] bg-black object-contain"
                />
              ) : (
                <video
                  src={clip.preview_url}
                  controls
                  preload="metadata"
                  className="mt-2 aspect-video w-full rounded-lg border border-[#241F1B] bg-black"
                />
              ))}
          </div>
        )}

        <div className="flex items-center gap-1.5">
          <Button
            variant={isSelected ? "primary" : "outline"}
            size="sm"
            className="h-7 flex-1 text-[11px]"
            onClick={() => onToggleSelect(clip)}
          >
            {isSelected && <Check className="h-3 w-3" />}
            {isSelected ? "Selected for B-roll" : "Select Clip"}
          </Button>
          {isImage && onUseAsIntro && (
            <button
              type="button"
              onClick={() => onUseAsIntro(clip)}
              className="rounded-full border border-[#29231F] px-2.5 py-1 text-[10px] font-medium text-[#A49B91] transition-colors hover:border-[#FF8847]/60 hover:text-[#F2EEE8]"
            >
              Use as Intro
            </button>
          )}
          {isImage && onUseAsOutro && (
            <button
              type="button"
              onClick={() => onUseAsOutro(clip)}
              className="rounded-full border border-[#29231F] px-2.5 py-1 text-[10px] font-medium text-[#A49B91] transition-colors hover:border-[#FF8847]/60 hover:text-[#F2EEE8]"
            >
              Use as Outro
            </button>
          )}
        </div>
      </div>
    </div>
  );
});
