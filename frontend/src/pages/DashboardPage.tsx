import { Link } from "react-router-dom";
import { ArrowRight, ArrowUpRight, Film, Play, UploadCloud } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { Button } from "@/components/common/Button";
import { StatusBanner } from "@/components/common/Alert";
import { useAppStore } from "@/store/useAppStore";
import { formatDuration } from "@/utils/format";

const SEGMENT_DOT_COLORS = {
  original_video: "#FF8847",
  stock_video: "#38BDF8",
  stock_image: "#FACC15",
  intro_card: "#C084FC",
  thank_you_card: "#C084FC",
} as const;

export function DashboardPage() {
  const {
    backendHealthError,
    sourceVideo,
    processedVideo,
    brollTargetVideo,
    brollOutputVideo,
    effect,
    processingStatus,
    timelineSegments,
    introConfig,
    outroConfig,
  } = useAppStore(
    useShallow((s) => ({
      backendHealthError: s.backendHealthError,
      sourceVideo: s.sourceVideo,
      processedVideo: s.processedVideo,
      brollTargetVideo: s.brollTargetVideo,
      brollOutputVideo: s.brollOutputVideo,
      effect: s.effect,
      processingStatus: s.processingStatus,
      timelineSegments: s.timelineSegments,
      introConfig: s.introConfig,
      outroConfig: s.outroConfig,
    }))
  );

  const primaryVideo = brollOutputVideo ?? processedVideo ?? sourceVideo ?? brollTargetVideo;
  const displaySource = sourceVideo ?? brollTargetVideo ?? processedVideo ?? brollOutputVideo;

  const statusPill =
    processingStatus === "processing" || processingStatus === "queued"
      ? "IN PROGRESS"
      : brollOutputVideo || processedVideo
        ? "READY"
        : primaryVideo
          ? "IN WORKSPACE"
          : "NO CLIP";

  const sequenceBars = (() => {
    const items: { id: string; color: string; weight: number }[] = [];
    if (introConfig.enabled) {
      items.push({
        id: "intro",
        color: SEGMENT_DOT_COLORS.intro_card,
        weight: Math.max(1, introConfig.duration || 4),
      });
    }
    if (timelineSegments.length > 0) {
      for (const seg of timelineSegments) {
        items.push({
          id: seg.segment_id,
          color: SEGMENT_DOT_COLORS[seg.segment_type] || SEGMENT_DOT_COLORS.original_video,
          weight: Math.max(1, seg.duration || 3),
        });
      }
    } else if (primaryVideo) {
      items.push({
        id: "orig-base",
        color: SEGMENT_DOT_COLORS.original_video,
        weight: Math.max(1, primaryVideo.metadata?.duration || 5),
      });
    }
    if (outroConfig.enabled) {
      items.push({
        id: "outro",
        color: SEGMENT_DOT_COLORS.thank_you_card,
        weight: Math.max(1, outroConfig.duration || 4),
      });
    }
    const total = items.reduce((sum, x) => sum + x.weight, 0) || 1;
    return items.map((x) => ({ ...x, pct: (x.weight / total) * 100 }));
  })();

  const effectSummary =
    effect === "blur"
      ? "Background blurred"
      : effect === "replace"
        ? "Custom background"
        : effect === "white"
          ? "White background"
          : "Original background";

  const recentRows = (() => {
    const rows: {
      id: string;
      title: string;
      subtitle: string;
      duration?: number;
      statusLabel: string;
      previewUrl: string | null;
      to: string;
    }[] = [];

    if (brollOutputVideo || processedVideo) {
      const out = (brollOutputVideo ?? processedVideo)!;
      const brollCount = timelineSegments.filter(
        (s) => s.segment_type === "stock_video" || s.segment_type === "stock_image"
      ).length;
      rows.push({
        id: out.videoId,
        title: out.downloadFilename || out.filename,
        subtitle: brollOutputVideo
          ? `${effectSummary} · ${brollCount} B-roll insert${brollCount === 1 ? "" : "s"}`
          : `${effectSummary} · Processed cut`,
        duration: out.metadata?.duration,
        statusLabel: "Processed ready",
        previewUrl: out.previewUrl ?? displaySource?.previewUrl ?? null,
        to: "/preview",
      });
    } else if (sourceVideo || brollTargetVideo) {
      const src = (sourceVideo ?? brollTargetVideo)!;
      rows.push({
        id: src.videoId,
        title: src.filename,
        subtitle:
          processingStatus === "failed"
            ? "Last processing run failed — retry in Editor"
            : "Uploaded source clip ready for editing",
        duration: src.metadata?.duration,
        statusLabel: "Active clip",
        previewUrl: src.previewUrl,
        to: "/editor",
      });
    }
    return rows;
  })();

  return (
    <div className="space-y-12 pb-6">
      {backendHealthError && (
        <StatusBanner
          variant="error"
          title="Backend API Unreachable"
          description={backendHealthError}
        />
      )}

      {/* Two-Column Editorial Hero matching Reference 1 */}
      <section className="grid items-start gap-10 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-6">
          <div className="space-y-3">
            <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#8C8277]">
              YOUR STUDIO
            </div>
            <h1 className="font-editorial text-5xl leading-[1.02] tracking-tight text-[#F2EEE8] sm:text-6xl">
              Welcome back.
              <span className="mt-1 block italic text-[#D9D0C5]">
                What are we cutting today?
              </span>
            </h1>
          </div>

          <p className="max-w-md text-sm leading-relaxed text-[#A49B91]">
            Bring one clip. Tidy the background, drop in B-roll where the story needs it, and
            review the final cut before you download.
          </p>

          <div className="flex flex-wrap items-center gap-5 pt-1">
            <Link to="/editor">
              <Button variant="primary" size="lg">
                Start Editing
                <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
            <Link
              to="/broll"
              className="text-sm font-medium text-[#A49B91] transition-colors hover:text-[#F2EEE8]"
            >
              or browse B-roll first
            </Link>
          </div>
        </div>

        {/* Current Workspace Card matching Reference 1 Right Column */}
        <div className="lg:col-span-6">
          {primaryVideo ? (
            <div className="space-y-3.5">
              <div className="group relative aspect-[16/9] overflow-hidden rounded-2xl border border-[#29231F] bg-[#12100E]">
                {primaryVideo.previewUrl ? (
                  <video
                    src={primaryVideo.previewUrl}
                    muted
                    playsInline
                    preload="metadata"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-[#7D756C]">
                    <Film className="h-8 w-8" />
                    <span className="text-xs">Preview stream ready in Editor</span>
                  </div>
                )}

                <span className="absolute left-3.5 top-3.5 rounded bg-[#0B0908]/80 px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-[#F2EEE8] border border-[#29231F]">
                  {statusPill}
                </span>

                <Link
                  to={processedVideo || brollOutputVideo ? "/preview" : "/editor"}
                  aria-label="Open active video workspace"
                  className="absolute bottom-3.5 right-3.5 flex h-10 w-10 items-center justify-center rounded-full bg-[#F2EEE8] text-[#140E0A] shadow-lg transition-transform group-hover:scale-105"
                >
                  <Play className="ml-0.5 h-4 w-4 fill-current" />
                </Link>
              </div>

              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="font-editorial text-2xl text-[#F2EEE8]">
                  {primaryVideo.filename.replace(/\.[^.]+$/, "")}
                </div>
                <div className="font-mono text-xs text-[#8C8277]">
                  {primaryVideo.metadata?.duration
                    ? `${formatDuration(primaryVideo.metadata.duration)} · `
                    : ""}
                  {processedVideo || brollOutputVideo ? "Output ready" : "Active workspace"}
                </div>
              </div>

              {/* Dynamic Sequence Strip matching Reference 1 */}
              <div className="space-y-2">
                <div className="flex h-1.5 w-full gap-1 overflow-hidden rounded-full bg-[#191512]">
                  {sequenceBars.map((bar) => (
                    <span
                      key={bar.id}
                      style={{ width: `${bar.pct}%`, backgroundColor: bar.color }}
                      className="h-full rounded-full transition-all"
                    />
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#8C8277]">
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
              </div>
            </div>
          ) : (
            <div className="flex aspect-[16/9] flex-col items-center justify-center rounded-2xl border border-dashed border-[#332B25] bg-[#110F0D] p-6 text-center">
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full border border-[#29231F] bg-[#181411] text-[#FF8847]">
                <UploadCloud className="h-5 w-5" />
              </div>
              <div className="font-editorial text-2xl text-[#F2EEE8]">No active clip yet</div>
              <p className="mt-1 max-w-xs text-xs leading-relaxed text-[#A49B91]">
                Upload a video in Video Editor to see your live project frame, duration, and
                timeline composition here.
              </p>
              <Link to="/editor" className="mt-4">
                <Button variant="outline" size="sm">
                  Open Video Editor
                </Button>
              </Link>
            </div>
          )}
        </div>
      </section>

      {/* Three Numbered Editorial Feature Sections matching Reference 1 */}
      <section className="grid divide-y divide-[#241F1B] border-y border-[#241F1B] md:grid-cols-3 md:divide-x md:divide-y-0">
        <Link
          to="/editor"
          className="group flex flex-col justify-between gap-4 py-6 md:pr-6"
        >
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs text-[#FF8847]">01</span>
            <ArrowUpRight className="h-4 w-4 text-[#7D756C] transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-[#FF8847]" />
          </div>
          <div>
            <h2 className="font-editorial text-3xl text-[#F2EEE8]">Video Editor</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[#A49B91]">
              Upload a clip, then blur, white-out or replace what&apos;s behind you.
            </p>
          </div>
        </Link>

        <Link
          to="/broll"
          className="group flex flex-col justify-between gap-4 py-6 md:px-6"
        >
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs text-[#FF8847]">02</span>
            <ArrowUpRight className="h-4 w-4 text-[#7D756C] transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-[#FF8847]" />
          </div>
          <div>
            <h2 className="font-editorial text-3xl text-[#F2EEE8]">AI B-roll</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[#A49B91]">
              Find stock footage from your transcript and arrange the sequence.
            </p>
          </div>
        </Link>

        <Link
          to="/preview"
          className="group flex flex-col justify-between gap-4 py-6 md:pl-6"
        >
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs text-[#FF8847]">03</span>
            <ArrowUpRight className="h-4 w-4 text-[#7D756C] transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-[#FF8847]" />
          </div>
          <div>
            <h2 className="font-editorial text-3xl text-[#F2EEE8]">Preview</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[#A49B91]">
              Compare with the original, review the final cut and download it.
            </p>
          </div>
        </Link>
      </section>

      {/* Recent Videos Section connected cleanly to live session workspace */}
      <section className="space-y-4">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="font-editorial text-3xl text-[#F2EEE8]">Recent videos</h2>
          <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-[#8C8277]">
            {recentRows.length} {recentRows.length === 1 ? "ACTIVE SESSION" : "PROJECTS"}
          </span>
        </div>

        {recentRows.length === 0 ? (
          <div className="rounded-xl border border-[#241F1B] bg-[#110F0D] px-5 py-6 text-center text-xs text-[#8C8277]">
            No videos in the current session yet. Upload a video in{" "}
            <Link to="/editor" className="text-[#FF8847] hover:underline">
              Video Editor
            </Link>{" "}
            to begin.
          </div>
        ) : (
          <div className="divide-y divide-[#211C18] border-y border-[#211C18]">
            {recentRows.map((row, index) => (
              <Link
                key={row.id}
                to={row.to}
                className="group flex flex-wrap items-center justify-between gap-4 py-4 transition-colors hover:bg-[#14110E] sm:px-2"
              >
                <div className="flex min-w-0 items-center gap-4">
                  <span className="w-6 font-mono text-xs text-[#7D756C]">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <div className="h-11 w-20 shrink-0 overflow-hidden rounded-md border border-[#29231F] bg-[#161310]">
                    {row.previewUrl ? (
                      <video
                        src={row.previewUrl}
                        muted
                        playsInline
                        preload="metadata"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-[#7D756C]">
                        <Film className="h-4 w-4" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-[#F2EEE8]">
                      {row.title.replace(/\.[^.]+$/, "")}
                    </div>
                    <div className="truncate text-xs text-[#8C8277]">{row.subtitle}</div>
                  </div>
                </div>

                <div className="flex items-center gap-5">
                  <div className="text-right">
                    <div className="font-mono text-xs text-[#F2EEE8]">
                      {row.duration ? formatDuration(row.duration) : "--:--"}
                    </div>
                    <div className="text-[11px] text-[#8C8277]">{row.statusLabel}</div>
                  </div>
                  <ArrowRight className="h-4 w-4 text-[#7D756C] transition-transform group-hover:translate-x-0.5 group-hover:text-[#FF8847]" />
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
