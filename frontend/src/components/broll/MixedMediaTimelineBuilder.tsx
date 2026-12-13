import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Film,
  GripVertical,
  Image as ImageIcon,
  Minus,
  Play,
  Plus,
  Square,
  Trash2,
  Type,
  Video,
} from "lucide-react";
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
  { label: string; dotColor: string; shortTag: string }
> = {
  intro_card: { label: "Intro card", dotColor: "#C084FC", shortTag: "INTRO CARD" },
  original_video: { label: "Original video", dotColor: "#FF8847", shortTag: "ORIGINAL VIDEO" },
  stock_video: { label: "Stock video", dotColor: "#38BDF8", shortTag: "STOCK VIDEO" },
  stock_image: { label: "Stock image", dotColor: "#FACC15", shortTag: "STOCK IMAGE" },
  thank_you_card: { label: "Thank-you card", dotColor: "#C084FC", shortTag: "OUTRO CARD" },
};

function SegmentIcon({ type }: { type: SegmentType }) {
  if (type === "stock_image") return <ImageIcon className="h-3.5 w-3.5 text-[#FACC15]" />;
  if (type === "stock_video") return <Film className="h-3.5 w-3.5 text-[#38BDF8]" />;
  if (type === "original_video") return <Video className="h-3.5 w-3.5 text-[#FF8847]" />;
  return <Type className="h-3.5 w-3.5 text-[#C084FC]" />;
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

  const selectedBodyIndex = selectedSegment
    ? segments.findIndex((s) => s.segment_id === selectedSegment.segment_id)
    : -1;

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
    <section className="space-y-4 rounded-2xl border border-[#29231F] bg-[#12100E] p-5 sm:p-6">
      {/* Header matching Reference 3 Sequence Panel */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-editorial text-3xl text-[#F2EEE8]">Sequence</h2>
          <p className="mt-0.5 text-xs text-[#A49B91]">
            Plays left to right. Select a segment to move, retime or remove it.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeVideo && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={onAddOriginalSegment}
            >
              <Plus className="h-3.5 w-3.5 text-[#FF8847]" />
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

      {/* Legend + Summary matching Reference 3 */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-[11px] text-[#8C8277]">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-[#FF8847]" />
            Original video
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-[#38BDF8]" />
            Stock video
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-[#FACC15]" />
            Stock image
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-[#C084FC]" />
            Title cards
          </span>
        </div>

        <span className="font-mono text-xs text-[#F2EEE8]">
          {effectiveSequence.length} segment{effectiveSequence.length === 1 ? "" : "s"} ·{" "}
          {formatDuration(totalDuration)}
        </span>
      </div>

      {/* Horizontal Visual Sequence Filmstrip matching Reference 3 */}
      {effectiveSequence.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#332B25] bg-[#0E0C0A] px-5 py-8 text-center text-xs text-[#8C8277]">
          Click the coral <strong className="text-[#FF8847]">+</strong> button on any stock video
          or image above, or click <strong className="text-[#F2EEE8]">Add Original Segment</strong>{" "}
          to arrange your mixed-media sequence.
        </div>
      ) : (
        <div className="flex gap-3 overflow-x-auto pb-2">
          {effectiveSequence.map((seg) => {
            const meta = TYPE_META[seg.segment_type];
            const isSelected = selectedSegment?.segment_id === seg.segment_id;
            const thumb = seg.thumbnail_url || seg.source_url;
            return (
              <button
                key={`strip-${seg.segment_id}`}
                type="button"
                onClick={() => onSelectPreview(seg.segment_id)}
                className={`relative h-24 w-36 shrink-0 overflow-hidden rounded-xl border text-left transition-all ${
                  isSelected
                    ? "border-[#FF8847] ring-2 ring-[#FF8847]/30"
                    : "border-[#29231F] hover:border-[#3A312B]"
                } bg-[#181411]`}
              >
                {seg.segment_type === "intro_card" || seg.segment_type === "thank_you_card" ? (
                  <div className="relative flex h-full w-full items-center justify-center p-2 text-center">
                    {thumb && (
                      <>
                        <img
                          src={thumb}
                          alt={seg.title || "Title card"}
                          className="absolute inset-0 h-full w-full object-cover opacity-55"
                        />
                        <div className="absolute inset-0 bg-[#0B0908]/60" />
                      </>
                    )}
                    <span className="relative z-10 line-clamp-2 font-editorial text-sm text-[#F2EEE8]">
                      {seg.title || meta.label}
                    </span>
                  </div>
                ) : thumb ? (
                  <img
                    src={thumb}
                    alt={seg.title || seg.keyword || meta.label}
                    className="h-full w-full object-cover opacity-85"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-[#7D756C]">
                    <SegmentIcon type={seg.segment_type} />
                  </div>
                )}

                <span className="absolute right-1.5 top-1.5 rounded bg-[#0B0908]/85 px-1.5 py-0.5 font-mono text-[10px] text-[#F2EEE8]">
                  {Math.round(seg.duration)}s
                </span>

                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#0B0908] via-[#0B0908]/80 to-transparent px-2 pb-1.5 pt-4">
                  <div
                    className="font-mono text-[9px] font-semibold uppercase tracking-wider"
                    style={{ color: meta.dotColor }}
                  >
                    {meta.shortTag}
                  </div>
                  <div className="truncate text-[11px] font-medium text-[#F2EEE8]">
                    {seg.title || seg.keyword || meta.label}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Active Segment Preview & Quick Control Strip */}
      {selectedSegment && (
        <div className="space-y-3 rounded-xl border border-[#241F1B] bg-[#0E0C0A] p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: TYPE_META[selectedSegment.segment_type].dotColor }}
              />
              <span className="font-medium text-[#A49B91]">
                {TYPE_META[selectedSegment.segment_type].label}
              </span>
              <span className="truncate font-semibold text-[#F2EEE8]">
                {selectedSegment.title || selectedSegment.keyword || selectedSegment.segment_id}
              </span>
            </div>

            {selectedBodyIndex >= 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-[#8C8277]">Duration</span>
                <button
                  type="button"
                  disabled={disabled}
                  aria-label="Decrease selected duration"
                  onClick={() =>
                    onUpdateSegment(selectedSegment.segment_id, {
                      duration: Math.max(0.5, Number((selectedSegment.duration - 1).toFixed(1))),
                    })
                  }
                  className="flex h-6 w-6 items-center justify-center rounded-full border border-[#29231F] bg-[#161310] text-[#A49B91] hover:text-[#F2EEE8]"
                >
                  <Minus className="h-3 w-3" />
                </button>
                <span className="min-w-[36px] text-center font-mono text-xs text-[#F2EEE8]">
                  {selectedSegment.duration}s
                </span>
                <button
                  type="button"
                  disabled={disabled}
                  aria-label="Increase selected duration"
                  onClick={() =>
                    onUpdateSegment(selectedSegment.segment_id, {
                      duration: Math.min(600, Number((selectedSegment.duration + 1).toFixed(1))),
                    })
                  }
                  className="flex h-6 w-6 items-center justify-center rounded-full border border-[#29231F] bg-[#161310] text-[#A49B91] hover:text-[#F2EEE8]"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>

          <div className="relative flex aspect-video max-h-52 w-full items-center justify-center overflow-hidden rounded-lg border border-[#241F1B] bg-black">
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
                    <div className="absolute inset-0 bg-[#0B0908]/65" />
                  </>
                )}
                <div className="relative z-10 px-4 text-center">
                  <div className="font-editorial text-2xl text-[#F2EEE8]">
                    {selectedSegment.title}
                  </div>
                  {selectedSegment.subtitle && (
                    <div className="mt-1 text-xs text-[#D9D0C5]">{selectedSegment.subtitle}</div>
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

      {/* Sortable Segment Rows for Precise Ordering, Retiming, Fit, and Transition Controls */}
      {segments.length > 0 && (
        <div className="space-y-2">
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
                className={`flex flex-col gap-3 rounded-xl border p-2.5 transition-colors sm:flex-row sm:items-center sm:justify-between ${
                  isSelected
                    ? "border-[#FF8847]/65 bg-[#1B1511]"
                    : "border-[#241F1B] bg-[#14110E]"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-[#6E665E]" />
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: meta.dotColor }}
                  />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium text-[#F2EEE8]">
                      #{idx + 1} {seg.title || seg.keyword || meta.label}
                    </div>
                    <div className="text-[10px] text-[#8C8277]">
                      {meta.label}
                      {seg.attribution ? ` · ${seg.attribution}` : ""}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {seg.segment_type === "original_video" && (
                    <div className="flex items-center gap-1">
                      <span className="text-[10px] text-[#8C8277]">Start</span>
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
                    <span className="text-[10px] text-[#8C8277]">Dur(s)</span>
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
                      className="h-7 rounded-md border border-[#29231F] bg-[#161310] px-1.5 text-[11px] text-[#F2EEE8]"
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
                    className="h-7 rounded-md border border-[#29231F] bg-[#161310] px-1.5 text-[11px] text-[#F2EEE8]"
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
                    disabled={disabled}
                    aria-label={`Remove segment ${idx + 1}`}
                    onClick={() => onRemoveSegment(seg.segment_id)}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-[#8C8277] hover:text-red-400" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
