import { Clock } from "lucide-react";
import type { CalculatedPlacement } from "@/types/api";
import {
  calculateTimelinePercentages,
  formatDuration,
  getSegmentColor,
} from "@/utils/format";

interface TimelineOverviewProps {
  title: string;
  totalDuration: number;
  items: {
    id: string | number;
    label: string;
    start: number;
    end: number;
    segmentIndex: number;
    sourceType?: "suggested" | "manual";
    detailLabel?: string;
  }[];
  statusLabel?: string;
}

export function TimelineOverview({
  title,
  totalDuration,
  items,
  statusLabel,
}: TimelineOverviewProps) {
  if (!totalDuration || totalDuration <= 0) {
    return null;
  }

  return (
    <div className="rounded-xl border border-[#29231F] bg-[#12100E] p-4">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Clock className="h-4 w-4 text-[#FF8847]" />
          <span className="text-xs font-semibold text-[#F2EEE8]">{title}</span>
        </div>
        <span className="font-mono text-xs text-[#34D399]">
          {statusLabel || `Total Duration: ${formatDuration(totalDuration)}`}
        </span>
      </div>

      <div className="relative mb-1.5 h-5 w-full overflow-hidden rounded-full border border-[#29231F] bg-[#181411]">
        {items.length === 0 ? (
          <div className="flex h-full items-center justify-center text-[11px] text-[#8C8277]">
            No transcript timestamps available for timeline placement
          </div>
        ) : (
          items.map((item) => {
            const { leftPct, widthPct } = calculateTimelinePercentages(
              item.start,
              item.end,
              totalDuration
            );
            const col = getSegmentColor(item.segmentIndex);
            return (
              <div
                key={`${item.id}-${item.start}`}
                style={{
                  left: `${leftPct}%`,
                  width: `${widthPct}%`,
                  backgroundColor: col.primary,
                }}
                title={`${item.label}: ${formatDuration(item.start)} - ${formatDuration(item.end)}`}
                className="absolute top-0 flex h-full items-center justify-center overflow-hidden border-r border-[#0B0908]/60 px-1 text-[10px] font-bold text-[#0B0908] opacity-90"
              >
                <span className="truncate">{item.label}</span>
              </div>
            );
          })
        )}
      </div>

      <div className="mb-2 flex justify-between font-mono text-[10px] text-[#7D756C]">
        <span>00:00</span>
        <span>{formatDuration(totalDuration)}</span>
      </div>

      {items.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {items.map((item) => {
            const range = `${formatDuration(item.start)} - ${formatDuration(item.end)}`;
            return (
              <span
                key={`legend-${item.id}-${item.start}`}
                className="rounded-md border border-[#29231F] bg-[#161310] px-2 py-0.5 font-mono text-[10px] text-[#A49B91]"
              >
                {item.sourceType === "manual"
                  ? "[MANUAL] "
                  : item.sourceType === "suggested"
                    ? "[AI] "
                    : ""}
                {item.label}: {range}
                {item.detailLabel ? ` (${item.detailLabel})` : ""}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function placementsToTimelineItems(placements: CalculatedPlacement[]) {
  return placements.map((p, idx) => ({
    id: p.clip.id,
    label: `#${idx + 1}`,
    start: p.start,
    end: p.end,
    segmentIndex: p.segment_index ?? idx,
    sourceType: p.clip.source_type === "manual" ? ("manual" as const) : ("suggested" as const),
    detailLabel: p.clip.keyword,
  }));
}
