import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Eye,
  Film,
  GripVertical,
  Image as ImageIcon,
  Layers,
  Play,
  Plus,
  Square,
  Trash2,
  Type,
  Video,
} from "lucide-react";
import { Card } from "@/components/common/Card";
import { Badge } from "@/components/common/Badge";
import { Button } from "@/components/common/Button";
import { Input } from "@/components/common/Alert";
import type {
  FitMode,
  SegmentType,
  TimelineSegment,
  TitleCardConfig,
  TransitionType,
} from "@/types/api";
import type { VideoAsset } from "@/store/useAppStore";
import { formatDuration } from "@/utils/format";

interface MixedMediaTimelineBuilderProps {
  activeVideo: VideoAsset | null;
  segments: TimelineSegment[];
  intro: TitleCardConfig;
  outro: TitleCardConfig;
  previewSegmentId: string | null;
  disabled?: boolean;
  onSelectPreview: (segmentId: string | null) => void;
  onAddOriginalSegment: () => void;
  onUpdateSegment: (segmentId: string, patch: Partial<TimelineSegment>) => void;
  onRemoveSegment: (segmentId: string) => void;
  onMoveSegment: (index: number, direction: "up" | "down") => void;
  onReorderSegments: (fromIndex: number, toIndex: number) => void;
}

const TYPE_META: Record<
  SegmentType,
  { label: string; color: string; badge: "violet" | "emerald" | "cyan" | "neutral" }
> = {
  intro_card: { label: "Intro Card", color: "#8B5CF6", badge: "violet" },
  original_video: { label: "Original Video", color: "#3B82F6", badge: "neutral" },
  stock_video: { label: "Stock Video", color: "#06B6D4", badge: "cyan" },
  stock_image: { label: "Stock Image", color: "#10B981", badge: "emerald" },
  thank_you_card: { label: "Thank-You Card", color: "#EC4899", badge: "violet" },
};

function SegmentIcon({ type }: { type: SegmentType }) {
  if (type === "stock_image") return <ImageIcon className="h-3.5 w-3.5 text-[#34D399]" />;
  if (type === "stock_video") return <Film className="h-3.5 w-3.5 text-[#67E8F9]" />;
  if (type === "original_video") return <Video className="h-3.5 w-3.5 text-[#93C5FD]" />;
  return <Type className="h-3.5 w-3.5 text-[#C4B5FD]" />;
}

export function MixedMediaTimelineBuilder({
  activeVideo,
  segments,
  intro,
  outro,
  previewSegmentId,
  disabled,
  onSelectPreview,
  onAddOriginalSegment,
  onUpdateSegment,
  onRemoveSegment,
  onMoveSegment,
  onReorderSegments,
}: MixedMediaTimelineBuilderProps) {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [simulating, setSimulating] = useState(false);

  const effectiveSequence = useMemo(() => {
    const seq: TimelineSegment[] = [];
    if (intro.enabled) {
      seq.push({
        segment_id: "__intro__",
        segment_type: "intro_card",
        order: 0,
        title: intro.title || "Intro Title",
        subtitle: intro.subtitle,
        source_url: intro.image_url,
        thumbnail_url: intro.thumbnail_url || intro.image_url,
        start_time: 0,
        duration: intro.duration || 4,
        fit_mode: intro.fit_mode,
        transition: intro.transition || "none",
        attribution: intro.attribution,
        background_color: intro.background_color,
      });
    }
    for (const s of segments) {
      seq.push(s);
    }
    if (outro.enabled) {
      seq.push({
        segment_id: "__outro__",
        segment_type: "thank_you_card",
        order: seq.length,
        title: outro.title || "Thank You for Watching",
        subtitle: outro.subtitle,
        source_url: outro.image_url,
        thumbnail_url: outro.thumbnail_url || outro.image_url,
        start_time: 0,
        duration: outro.duration || 4,
        fit_mode: outro.fit_mode,
        transition: outro.transition || "none",
        attribution: outro.attribution,
        background_color: outro.background_color,
      });
    }
    return seq;
  }, [intro, outro, segments]);

  const totalDuration = useMemo(
    () => effectiveSequence.reduce((acc, s) => acc + Math.max(0.1, Number(s.duration) || 0), 0),
    [effectiveSequence]
  );

  const selectedSegment =
    effectiveSequence.find((s) => s.segment_id === previewSegmentId) ??
    effectiveSequence[0] ??
    null;

  // Step through sequence preview automatically when Play Sequence is active
  useEffect(() => {
    if (!simulating || effectiveSequence.length === 0) return;
    const currentIdx = Math.max(
      0,
      effectiveSequence.findIndex((s) => s.segment_id === selectedSegment?.segment_id)
    );
    const currentSeg = effectiveSequence[currentIdx];
    const stepMs = Math.min(4000, Math.max(800, Math.round((currentSeg?.duration || 2) * 500)));
    const timer = setTimeout(() => {
      const nextIdx = currentIdx + 1;
      if (nextIdx >= effectiveSequence.length) {
        setSimulating(false);
        onSelectPreview(effectiveSequence[0].segment_id);
      } else {
        onSelectPreview(effectiveSequence[nextIdx].segment_id);
      }
    }, stepMs);
    return () => clearTimeout(timer);
  }, [simulating, effectiveSequence, selectedSegment?.segment_id, onSelectPreview]);

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-[#9B82FF]" />
          <div>
            <h2 className="text-sm font-semibold text-white">
              Mixed-Media Sequence Timeline ({effectiveSequence.length})
            </h2>
            <p className="text-[11px] text-[#7A7F99]">
              Combine intro card, original video segments, stock images, stock videos, and thank-you card in exact playback order.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs font-semibold text-[#34D399]">
            Total: {totalDuration.toFixed(1)}s
          </span>
          {activeVideo && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={onAddOriginalSegment}
            >
              <Plus className="h-3.5 w-3.5 text-[#93C5FD]" />
              Add Original Segment
            </Button>
          )}
          {effectiveSequence.length > 0 && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                if (simulating) {
                  setSimulating(false);
                } else {
                  if (!selectedSegment && effectiveSequence[0]) {
                    onSelectPreview(effectiveSequence[0].segment_id);
                  }
                  setSimulating(true);
                }
              }}
            >
              {simulating ? <Square className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              {simulating ? "Stop Preview" : "Preview Sequence"}
            </Button>
          )}
        </div>
      </div>

      {/* Visual Proportional Sequence Bar */}
      {effectiveSequence.length > 0 && totalDuration > 0 && (
        <div className="space-y-1.5 rounded-xl border border-[#1F2336] bg-[#0D0F17] p-3">
          <div className="flex h-7 w-full overflow-hidden rounded-md border border-[#252A3F] bg-[#161825]">
            {effectiveSequence.map((seg) => {
              const pct = Math.max(4, (seg.duration / totalDuration) * 100);
              const meta = TYPE_META[seg.segment_type];
              const isSelected = selectedSegment?.segment_id === seg.segment_id;
              return (
                <button
                  key={`bar-${seg.segment_id}`}
                  type="button"
                  onClick={() => onSelectPreview(seg.segment_id)}
                  style={{ width: `${pct}%`, backgroundColor: meta.color }}
                  title={`${meta.label}: ${seg.title || seg.keyword || seg.segment_id} (${seg.duration}s)`}
                  className={`flex h-full items-center justify-center truncate border-r border-white/25 px-1.5 text-[10px] font-bold text-white transition-opacity ${
                    isSelected ? "opacity-100 ring-2 ring-inset ring-white" : "opacity-80 hover:opacity-100"
                  }`}
                >
                  <span className="truncate">{meta.label}</span>
                </button>
              );
            })}
          </div>
          <div className="flex justify-between font-mono text-[10px] text-[#6B7280]">
            <span>00:00</span>
            <span>{formatDuration(totalDuration)}</span>
          </div>
        </div>
      )}

      {/* Sequence Segment Preview Stage */}
      {selectedSegment && (
        <div className="rounded-xl border border-[#23263B] bg-[#0E0F17] p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <Eye className="h-3.5 w-3.5 text-[#9B82FF]" />
              <span className="font-semibold text-white">
                {TYPE_META[selectedSegment.segment_type].label}:{" "}
                {selectedSegment.title || selectedSegment.keyword || selectedSegment.segment_id}
              </span>
              <Badge variant={TYPE_META[selectedSegment.segment_type].badge}>
                {selectedSegment.duration.toFixed(1)}s • {selectedSegment.fit_mode}
              </Badge>
            </div>
            <span className="text-[10px] text-[#7A7F99]">
              Sequence preview only — final MP4 rendered by FFmpeg on backend
            </span>
          </div>

          <div className="relative flex aspect-video max-h-56 w-full items-center justify-center overflow-hidden rounded-lg border border-[#222436] bg-black">
            {selectedSegment.segment_type === "intro_card" ||
            selectedSegment.segment_type === "thank_you_card" ? (
              <>
                {(selectedSegment.thumbnail_url || selectedSegment.source_url) && (
                  <>
                    <img
                      src={selectedSegment.thumbnail_url || selectedSegment.source_url || ""}
                      alt={selectedSegment.title || "Title card preview"}
                      className={`absolute inset-0 h-full w-full ${
                        selectedSegment.fit_mode === "contain" ? "object-contain" : "object-cover"
                      }`}
                    />
                    <div className="absolute inset-0 bg-[#0A0C16]/65" />
                  </>
                )}
                <div className="relative z-10 px-4 text-center">
                  <div className="text-base font-bold text-white">{selectedSegment.title}</div>
                  {selectedSegment.subtitle && (
                    <div className="mt-1 text-xs text-[#D6DAEB]">{selectedSegment.subtitle}</div>
                  )}
                </div>
              </>
            ) : selectedSegment.segment_type === "stock_image" ? (
              <img
                src={selectedSegment.source_url || selectedSegment.thumbnail_url || ""}
                alt={selectedSegment.keyword || "Stock image segment"}
                className={`h-full w-full ${
                  selectedSegment.fit_mode === "contain" ? "object-contain" : "object-cover"
                }`}
              />
            ) : (
              <video
                key={selectedSegment.source_url || selectedSegment.segment_id}
                src={selectedSegment.source_url || activeVideo?.previewUrl || undefined}
                controls
                muted={selectedSegment.segment_type === "stock_video"}
                className="h-full w-full object-contain"
              />
            )}
          </div>
        </div>
      )}

      {/* Segment List */}
      {segments.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#2B2E45] bg-[#0E0F17] px-4 py-6 text-center text-xs text-[#8D91A5]">
          Add your original video, stock images, or stock videos using{" "}
          <strong className="text-white">+ Sequence</strong> or{" "}
          <strong className="text-white">Add Original Segment</strong> to arrange a custom mixed-media timeline.
        </div>
      ) : (
        <div className="space-y-2.5">
          {segments.map((seg, idx) => {
            const meta = TYPE_META[seg.segment_type];
            const isSelected = selectedSegment?.segment_id === seg.segment_id;
            return (
              <div
                key={seg.segment_id}
                draggable={!disabled}
                onDragStart={() => setDragIndex(idx)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (dragIndex !== null && dragIndex !== idx) {
                    onReorderSegments(dragIndex, idx);
                  }
                  setDragIndex(null);
                }}
                className={`flex flex-col gap-3 rounded-xl border p-3 transition-colors sm:flex-row sm:items-center sm:justify-between ${
                  isSelected
                    ? "border-[#6D4AFF] bg-[#6D4AFF]/10"
                    : "border-[#222436] bg-[#0E0F17]"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-[#555A77]" />
                  {seg.thumbnail_url ? (
                    <img
                      src={seg.thumbnail_url}
                      alt={seg.title || seg.keyword || "Segment thumbnail"}
                      className="h-10 w-14 shrink-0 rounded object-cover"
                    />
                  ) : (
                    <div className="flex h-10 w-14 shrink-0 items-center justify-center rounded bg-[#161825]">
                      <SegmentIcon type={seg.segment_type} />
                    </div>
                  )}
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-white">
                        #{idx + 1} {seg.title || seg.keyword || meta.label}
                      </span>
                      <Badge variant={meta.badge}>{meta.label}</Badge>
                    </div>
                    {seg.attribution && (
                      <div className="truncate text-[10px] text-[#7A7F99]">{seg.attribution}</div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {seg.segment_type === "original_video" && (
                    <div className="flex items-center gap-1">
                      <span className="text-[10px] text-[#8D91A5]">Start</span>
                      <Input
                        type="number"
                        step="0.5"
                        min={0}
                        disabled={disabled}
                        aria-label={`Start offset for segment ${seg.segment_id}`}
                        value={seg.start_time}
                        onChange={(e) =>
                          onUpdateSegment(seg.segment_id, {
                            start_time: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className="h-7 w-16 text-xs"
                      />
                    </div>
                  )}

                  <div className="flex items-center gap-1">
                    <span className="text-[10px] text-[#8D91A5]">Dur(s)</span>
                    <Input
                      type="number"
                      step="0.5"
                      min={0.5}
                      max={600}
                      disabled={disabled}
                      aria-label={`Duration for segment ${seg.segment_id}`}
                      value={seg.duration}
                      onChange={(e) =>
                        onUpdateSegment(seg.segment_id, {
                          duration: Math.max(0.5, Number(e.target.value) || 0.5),
                        })
                      }
                      className="h-7 w-16 text-xs"
                    />
                  </div>

                  {seg.segment_type !== "original_video" && (
                    <select
                      aria-label={`Fit mode for segment ${seg.segment_id}`}
                      value={seg.fit_mode}
                      disabled={disabled}
                      onChange={(e) =>
                        onUpdateSegment(seg.segment_id, { fit_mode: e.target.value as FitMode })
                      }
                      className="h-7 rounded-md border border-[#222436] bg-[#14151F] px-1.5 text-[11px] text-white"
                    >
                      <option value="cover">Cover</option>
                      <option value="contain">Contain</option>
                    </select>
                  )}

                  <select
                    aria-label={`Transition for segment ${seg.segment_id}`}
                    value={seg.transition}
                    disabled={disabled}
                    onChange={(e) =>
                      onUpdateSegment(seg.segment_id, {
                        transition: e.target.value as TransitionType,
                      })
                    }
                    className="h-7 rounded-md border border-[#222436] bg-[#14151F] px-1.5 text-[11px] text-white"
                  >
                    <option value="none">Cut</option>
                    <option value="fade">Fade</option>
                  </select>

                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={disabled || idx === 0}
                    aria-label={`Move segment ${idx + 1} up`}
                    onClick={() => onMoveSegment(idx, "up")}
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={disabled || idx === segments.length - 1}
                    aria-label={`Move segment ${idx + 1} down`}
                    onClick={() => onMoveSegment(idx, "down")}
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Preview segment ${idx + 1}`}
                    onClick={() => onSelectPreview(seg.segment_id)}
                  >
                    <Eye className="h-3.5 w-3.5 text-[#9B82FF]" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={disabled}
                    aria-label={`Remove segment ${idx + 1}`}
                    onClick={() => onRemoveSegment(seg.segment_id)}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-[#8D91A5] hover:text-red-400" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}
