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
    <div className="rounded-xl border border-[#1f2336] bg-[#0d0f17] p-4">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Clock className="h-4 w-4 text-[#a78bfa]" />
          <span className="text-sm font-semibold text-white">{title}</span>
        </div>
        <span className="font-mono text-xs font-semibold text-[#34d399]">
          {statusLabel || `Total Duration: ${formatDuration(totalDuration)}`}
        </span>
      </div>

      <div className="relative mb-1.5 h-6 w-full overflow-hidden rounded-md border border-[#252a3f] bg-[#161825]">
        {items.length === 0 ? (
          <div className="flex h-full items-center justify-center text-xs text-[#8b90a7]">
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
                className="absolute top-0 flex h-full items-center justify-center overflow-hidden border-r border-white/30 px-1 text-[10px] font-bold text-white opacity-90"
              >
                <span className="truncate">{item.label}</span>
              </div>
            );
          })
        )}
      </div>

      <div className="mb-2 flex justify-between font-mono text-[10px] text-[#6b7280]">
        <span>00:00</span>
        <span>{formatDuration(totalDuration)}</span>
      </div>

      {items.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {items.map((item) => {
            const col = getSegmentColor(item.segmentIndex);
            const range = `${formatDuration(item.start)} - ${formatDuration(item.end)}`;
            return (
              <span
                key={`legend-${item.id}-${item.start}`}
                style={{
                  backgroundColor: col.bg,
                  borderColor: col.border,
                  color: col.light,
                }}
                className="rounded border px-2 py-0.5 font-mono text-[11px] font-semibold"
              >
                {item.sourceType === "manual" ? "[MANUAL] " : item.sourceType === "suggested" ? "[SUGGESTED] " : ""}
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
    label: `Clip #${p.clip.id}`,
    start: p.start,
    end: p.end,
    segmentIndex: p.segment_index ?? idx,
    sourceType: p.clip.source_type,
    detailLabel: `${Math.max(0, p.end - p.start).toFixed(1)}s`,
  }));
}
