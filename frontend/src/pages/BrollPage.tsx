import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Brain,
  CheckCircle2,
  Clock,
  Film,
  HelpCircle,
  Mic,
  Play,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Card, CardHeader, StepBadge } from "@/components/common/Card";
import { Badge, ProgressBar } from "@/components/common/Badge";
import { Button } from "@/components/common/Button";
import { Input, StatusBanner } from "@/components/common/Alert";
import { VideoDropzone } from "@/components/upload/VideoDropzone";
import { VideoPlayer } from "@/components/preview/VideoPlayer";
import { StockClipCard } from "@/components/broll/StockClipCard";
import { TimelineOverview, placementsToTimelineItems } from "@/components/broll/TimelineOverview";
import { useAppStore } from "@/store/useAppStore";
import { formatDuration } from "@/utils/format";

export interface BrollActionHandlers {
  onUploadBrollVideo: (file: File) => Promise<void>;
  onTranscribe: () => Promise<void>;
  onGenerateKeywords: () => Promise<void>;
  onSearchSuggested: () => Promise<void>;
  onSearchManual: (query: string) => Promise<void>;
  onSyncPlacements: () => Promise<void>;
  onComposeBroll: () => Promise<void>;
  onRefreshBrollVideoUrl: () => Promise<void>;
}

export function BrollPage({ handlers }: { handlers?: BrollActionHandlers }) {
  const navigate = useNavigate();
  const [showHelp, setShowHelp] = useState(false);
  const [showTargetPreview, setShowTargetPreview] = useState(false);
  const [brollUploadPct, setBrollUploadPct] = useState<number | null>(null);
  const [manualInput, setManualInput] = useState("");
  const [keywordsLoading, setKeywordsLoading] = useState(false);
  const [suggestedLoading, setSuggestedLoading] = useState(false);
  const [manualLoading, setManualLoading] = useState(false);

  const {
    processedVideo,
    brollTargetVideo,
    brollTranscriptionStatus,
    brollTranscriptionProgress,
    brollTranscriptionMessage,
    brollTranscriptionError,
    transcript,
    keywords,
    keywordsError,
    suggestedClips,
    suggestedError,
    manualQuery,
    manualClips,
    manualError,
    selectedClips,
    placements,
    brollComposeStatus,
    brollComposeProgress,
    brollComposeMessage,
    brollComposeError,
    setBrollTargetVideo,
    toggleClipSelection,
    removeSelectedClip,
    updatePlacementTime,
  } = useAppStore();

  // Active target video in B-roll workspace (either transferred from Editor or uploaded directly)
  const activeVideo = brollTargetVideo ?? processedVideo;
  const totalDuration =
    activeVideo?.metadata?.duration ||
    (transcript && transcript.length > 0
      ? Math.max(...transcript.map((s) => s.end))
      : 0);

  const isTranscribing =
    brollTranscriptionStatus === "queued" || brollTranscriptionStatus === "processing";
  const isComposing =
    brollComposeStatus === "queued" || brollComposeStatus === "processing";

  const selectedIds = new Set(selectedClips.map((c) => String(c.id)));

  const handleToggleClip = async (clip: (typeof selectedClips)[number]) => {
    toggleClipSelection(clip);
    if (handlers) {
      await handlers.onSyncPlacements();
    }
  };

  const handleRemoveClip = async (clipId: string | number) => {
    removeSelectedClip(clipId);
    if (handlers) {
      await handlers.onSyncPlacements();
    }
  };

  const handleUpload = async (file: File) => {
    if (!handlers) return;
    setBrollUploadPct(5);
    try {
      await handlers.onUploadBrollVideo(file);
      setShowTargetPreview(true);
    } finally {
      setBrollUploadPct(null);
    }
  };

  const suggestedCount = selectedClips.filter((c) => c.source_type !== "manual").length;
  const manualCount = selectedClips.filter((c) => c.source_type === "manual").length;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#2b2f48] bg-[#1a1c2a]">
            <Sparkles className="h-5 w-5 text-[#a78bfa]" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white">AI B-roll Editor</h1>
            <p className="mt-0.5 text-sm text-[#8b90a7]">
              Transcribe your video, generate stock footage keywords, search relevant clips, and
              add B-rolls to your video.
            </p>
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={() => setShowHelp((v) => !v)}>
          <HelpCircle className="h-4 w-4" />
          How It Works
        </Button>
      </div>

      {/* Expandable How It Works Guide */}
      {showHelp && (
        <Card className="border-[#6c5ce7] bg-[#6c5ce7]/10">
          <div className="mb-3 text-sm font-semibold text-white">How AI B-roll Editing Works</div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <div className="text-xs font-semibold text-[#a78bfa]">1. Transcription</div>
              <p className="mt-1 text-xs text-[#8b90a7]">
                Audio is transcribed into timestamped segments using Groq Whisper.
              </p>
            </div>
            <div>
              <div className="text-xs font-semibold text-[#a78bfa]">2. AI Keywords</div>
              <p className="mt-1 text-xs text-[#8b90a7]">
                Groq LLM extracts context queries for each sentence.
              </p>
            </div>
            <div>
              <div className="text-xs font-semibold text-[#34d399]">3. Suggested Footage</div>
              <p className="mt-1 text-xs text-[#8b90a7]">
                Stock video clips are suggested based on AI keywords from Pixabay.
              </p>
            </div>
            <div>
              <div className="text-xs font-semibold text-[#67e8f9]">4. Manual Search</div>
              <p className="mt-1 text-xs text-[#8b90a7]">
                Search and pick custom stock clips with your own search terms.
              </p>
            </div>
            <div>
              <div className="text-xs font-semibold text-[#a78bfa]">5. B-roll Overlay</div>
              <p className="mt-1 text-xs text-[#8b90a7]">
                FFmpeg stitches and overlays all selected B-roll clips onto your video.
              </p>
            </div>
          </div>
        </Card>
      )}

      {/* Input Video Card */}
      <Card>
        <div className="mb-4">
          <div className="flex items-center gap-2 text-base font-semibold text-white">
            <Play className="h-4 w-4 text-[#a78bfa]" />
            Input Video
          </div>
          <p className="mt-0.5 text-xs text-[#8b90a7]">
            Use the processed video from the Editor or upload a new video to continue.
          </p>
        </div>

        <div className="grid items-center gap-4 lg:grid-cols-11">
          {/* Option A: Detected / Active Video */}
          <div className="lg:col-span-5">
            {activeVideo ? (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-[#10b981] bg-[#10b981]/5 px-4 py-3.5">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#10b981] text-[#0b0d14]">
                    <CheckCircle2 className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#10b981]">
                      {brollTargetVideo ? "Video Ready for B-roll" : "Processed Video Detected"}
                    </div>
                    <div className="truncate text-xs text-[#8b90a7]">{activeVideo.filename}</div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setShowTargetPreview((v) => !v)}
                  >
                    {showTargetPreview ? "Close" : "Preview"}
                  </Button>
                  {brollTargetVideo && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Clear target video"
                      onClick={() => setBrollTargetVideo(null)}
                    >
                      <Trash2 className="h-4 w-4 text-[#9ca3af] hover:text-red-400" />
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-3 rounded-xl border border-dashed border-[#282d44] bg-[#10121c]/60 px-4 py-4">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#1a1d2d] text-[#6b7280]">
                  <Film className="h-4 w-4" />
                </div>
                <div>
                  <div className="text-sm font-medium text-[#9ca3af]">
                    No Processed Video Detected
                  </div>
                  <div className="text-xs text-[#6b7280]">
                    Process a video in the Editor tab or upload directly.
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-center lg:col-span-1">
            <span className="flex h-8 w-8 items-center justify-center rounded-full border border-[#282d44] bg-[#12141e] text-[11px] font-bold text-[#8b90a7]">
              OR
            </span>
          </div>

          {/* Option B: Upload Video */}
          <div className="lg:col-span-5">
            <VideoDropzone
              accept=".mp4,.mov,.avi,video/mp4,video/quicktime,video/x-msvideo"
              title="Upload a Video"
              subtitle="Drag and drop or click to browse"
              buttonLabel="Choose Video"
              disabled={isTranscribing || isComposing}
              uploadProgress={brollUploadPct}
              onFileSelected={handleUpload}
            />
          </div>
        </div>

        {showTargetPreview && activeVideo?.previewUrl && (
          <div className="mt-4 max-w-2xl">
            <VideoPlayer
              label="Active B-roll Target Video"
              accent="emerald"
              src={activeVideo.previewUrl}
              onRefreshUrl={handlers?.onRefreshBrollVideoUrl}
            />
          </div>
        )}
      </Card>

      {/* CARD 1: Video Transcription */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2.5">
            <StepBadge step={1} />
            <h2 className="text-base font-semibold text-white">Video Transcription</h2>
          </div>
          <Button
            variant="primary"
            size="sm"
            disabled={isTranscribing}
            onClick={() => handlers?.onTranscribe()}
          >
            <Mic className="h-3.5 w-3.5" />
            {isTranscribing ? "Transcribing..." : "Create Transcript"}
          </Button>
        </CardHeader>
        <p className="mb-4 text-xs text-[#8b90a7]">
          Extract audio and generate timestamped transcript segments for accurate B-roll matching.
        </p>

        {isTranscribing && (
          <div className="mb-4 space-y-2">
            <ProgressBar value={brollTranscriptionProgress} />
            <StatusBanner
              variant="processing"
              title={`Transcribing (${brollTranscriptionProgress}%)`}
              description={brollTranscriptionMessage}
            />
          </div>
        )}

        {brollTranscriptionError && (
          <StatusBanner
            variant="error"
            title="Transcription failed"
            description={brollTranscriptionError}
            className="mb-4"
          />
        )}

        {transcript === null ? (
          <div className="rounded-xl border border-dashed border-[#282d44] bg-[#10121c] px-4 py-7 text-center">
            <Mic className="mx-auto mb-2 h-6 w-6 text-[#9ca3af]" />
            <div className="text-sm font-medium text-[#d1d5db]">Transcript Workspace Ready</div>
            <div className="mt-1 text-xs text-[#6b7280]">
              Your video transcript will appear here.
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <StatusBanner
              variant="success"
              title="Transcription completed successfully."
              description={`Extracted ${transcript.length} timestamped segments via Groq Whisper.`}
            />
            <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
              {transcript.map((seg, i) => (
                <div
                  key={`${seg.start}-${seg.end}-${i}`}
                  className="flex flex-col gap-1.5 rounded-lg border border-[#1f2336] bg-[#0d0f17] px-3.5 py-2.5 sm:flex-row sm:items-start sm:gap-3"
                >
                  <span className="shrink-0 rounded border border-[#7c5cfc]/30 bg-[#7c5cfc]/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#c4b5fd]">
                    {formatDuration(seg.start)} - {formatDuration(seg.end)}
                  </span>
                  <span className="text-sm text-[#e5e7eb]">{seg.text}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* CARD 2: AI Keyword Generation */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2.5">
            <StepBadge step={2} />
            <h2 className="text-base font-semibold text-white">AI Keyword Generation</h2>
          </div>
          <Button
            variant="primary"
            size="sm"
            disabled={keywordsLoading}
            onClick={async () => {
              if (!handlers) return;
              setKeywordsLoading(true);
              try {
                await handlers.onGenerateKeywords();
              } finally {
                setKeywordsLoading(false);
              }
            }}
          >
            <Brain className="h-3.5 w-3.5" />
            {keywordsLoading ? "Generating..." : "Generate Keywords"}
          </Button>
        </CardHeader>
        <p className="mb-4 text-xs text-[#8b90a7]">
          Generate context-aware visual search queries from your transcript using Groq LLM.
        </p>

        {keywordsError && (
          <StatusBanner
            variant="error"
            title="Keyword generation failed"
            description={keywordsError}
            className="mb-4"
          />
        )}

        {keywords === null ? (
          <div className="rounded-xl border border-dashed border-[#282d44] bg-[#10121c] px-4 py-7 text-center">
            <Brain className="mx-auto mb-2 h-6 w-6 text-[#9ca3af]" />
            <div className="text-sm font-medium text-[#d1d5db]">AI Suggestions Ready</div>
            <div className="mt-1 text-xs text-[#6b7280]">
              Automated keyword pills and search queries will populate here.
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <StatusBanner
              variant="success"
              title="Keyword generation completed successfully."
              description={`Generated ${keywords.length} visual B-roll keywords.`}
            />
            <div className="flex flex-wrap gap-2">
              {keywords.map((kw) => (
                <span
                  key={kw}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#a78bfa]/30 bg-[#6c5ce7]/15 px-3.5 py-1.5 text-xs font-medium text-[#e0e7ff]"
                >
                  <Search className="h-3 w-3 text-[#a78bfa]" />
                  {kw}
                </span>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* CARD 3: Suggested Stock Footage */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2.5">
            <StepBadge step={3} accent="emerald" />
            <h2 className="text-base font-semibold text-white">Suggested Stock Footage</h2>
          </div>
          <Button
            variant="primary"
            size="sm"
            disabled={suggestedLoading}
            onClick={async () => {
              if (!handlers) return;
              setSuggestedLoading(true);
              try {
                await handlers.onSearchSuggested();
              } finally {
                setSuggestedLoading(false);
              }
            }}
          >
            <Search className="h-3.5 w-3.5" />
            {suggestedLoading ? "Searching..." : "Search Footage"}
          </Button>
        </CardHeader>
        <p className="mb-4 text-xs text-[#8b90a7]">
          Display stock footage suggestions based on AI-generated keywords.
        </p>

        {suggestedError && (
          <StatusBanner
            variant="error"
            title="Stock footage search failed"
            description={suggestedError}
            className="mb-4"
          />
        )}

        {suggestedClips === null ? (
          <div className="rounded-xl border border-dashed border-[#282d44] bg-[#10121c] px-4 py-7 text-center">
            <Film className="mx-auto mb-2 h-6 w-6 text-[#9ca3af]" />
            <div className="text-sm font-medium text-[#d1d5db]">Footage Gallery Ready</div>
            <div className="mt-1 text-xs text-[#6b7280]">
              Search results and clip previews will appear here.
            </div>
          </div>
        ) : suggestedClips.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#282d44] bg-[#10121c] px-4 py-6 text-center text-sm text-[#9ca3af]">
            No matching stock footage found for the generated keywords.
          </div>
        ) : (
          <div className="space-y-4">
            <StatusBanner
              variant="success"
              title="Stock footage search completed."
              description={`Found ${suggestedClips.length} relevant video clips from Pixabay.`}
            />

            {totalDuration > 0 && (
              <TimelineOverview
                title="Original Video Timeline & B-roll Placements"
                totalDuration={totalDuration}
                items={suggestedClips
                  .filter((c) => c.suggested_placement)
                  .map((c, idx) => ({
                    id: c.id,
                    label: `#${idx + 1}`,
                    start: c.suggested_placement!.start,
                    end: c.suggested_placement!.end,
                    segmentIndex: c.suggested_placement!.segment_index,
                    detailLabel: c.keyword,
                  }))}
              />
            )}

            <div className="grid gap-4 md:grid-cols-2">
              {suggestedClips.map((clip, idx) => (
                <StockClipCard
                  key={`sug-${clip.id}`}
                  clip={clip}
                  index={idx}
                  isSelected={selectedIds.has(String(clip.id))}
                  totalVideoDuration={totalDuration}
                  onToggleSelect={handleToggleClip}
                />
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* CARD 4: Manual Stock Footage Search */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2.5">
            <StepBadge step={4} accent="cyan" />
            <h2 className="text-base font-semibold text-white">Manual Stock Footage Search</h2>
          </div>
        </CardHeader>
        <p className="mb-4 text-xs text-[#8b90a7]">
          Search for and select stock footage independently using your own keywords. Multi-search
          keeps all previously selected clips.
        </p>

        <form
          className="mb-4 flex flex-col gap-2 sm:flex-row"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!handlers) return;
            setManualLoading(true);
            try {
              await handlers.onSearchManual(manualInput);
            } finally {
              setManualLoading(false);
            }
          }}
        >
          <Input
            value={manualInput}
            onChange={(e) => setManualInput(e.target.value)}
            placeholder="Enter custom keywords (e.g. coffee shop, nature drone, tech workspace)..."
            aria-label="Manual stock footage search query"
          />
          <Button type="submit" variant="primary" disabled={manualLoading} className="shrink-0">
            <Search className="h-4 w-4" />
            {manualLoading ? "Searching..." : "Search Footage"}
          </Button>
        </form>

        {manualError && (
          <StatusBanner
            variant="error"
            title="Manual stock search failed"
            description={manualError}
            className="mb-4"
          />
        )}

        {manualClips === null ? (
          <div className="rounded-xl border border-dashed border-[#282d44] bg-[#10121c] px-4 py-7 text-center">
            <Search className="mx-auto mb-2 h-6 w-6 text-[#67e8f9]" />
            <div className="text-sm font-medium text-[#d1d5db]">Manual Stock Search Ready</div>
            <div className="mt-1 text-xs text-[#6b7280]">
              Enter any topic or action above to find custom stock video cutaways.
            </div>
          </div>
        ) : manualClips.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#282d44] bg-[#10121c] px-4 py-6 text-center text-sm text-[#9ca3af]">
            No matching stock footage found for &ldquo;{manualQuery}&rdquo;.
          </div>
        ) : (
          <div className="space-y-4">
            <StatusBanner
              variant="success"
              title="Manual search completed."
              description={`Found ${manualClips.length} video clips for "${manualQuery}" from Pixabay.`}
            />
            <div className="grid gap-4 md:grid-cols-2">
              {manualClips.map((clip, idx) => (
                <StockClipCard
                  key={`man-${clip.id}`}
                  clip={clip}
                  index={idx}
                  isSelected={selectedIds.has(String(clip.id))}
                  totalVideoDuration={totalDuration}
                  onToggleSelect={handleToggleClip}
                />
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* CARD 5: B-roll Placement & Timeline */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2.5">
            <StepBadge step={5} />
            <h2 className="text-base font-semibold text-white">B-roll Placement &amp; Timeline</h2>
          </div>
          <Button
            variant="primary"
            disabled={selectedClips.length === 0 || !activeVideo || isComposing}
            onClick={() => handlers?.onComposeBroll()}
          >
            <Play className="h-4 w-4" />
            {isComposing ? "Generating Video..." : "Generate Video"}
          </Button>
        </CardHeader>
        <p className="mb-4 text-xs text-[#8b90a7]">
          Combine selected AI-suggested and manual stock footage and position each cutaway on the
          video timeline.
        </p>

        {isComposing && (
          <div className="mb-4 space-y-2">
            <ProgressBar value={brollComposeProgress} />
            <StatusBanner
              variant="processing"
              title={`Rendering B-roll Video (${brollComposeProgress}%)`}
              description={brollComposeMessage}
            />
          </div>
        )}

        {brollComposeError && (
          <StatusBanner
            variant="error"
            title="Video Generation Error"
            description={brollComposeError}
            className="mb-4"
          />
        )}

        {selectedClips.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#282d44] bg-[#10121c] px-4 py-7 text-center">
            <Clock className="mx-auto mb-2 h-6 w-6 text-[#9ca3af]" />
            <div className="text-sm font-medium text-[#d1d5db]">No Stock Footage Selected</div>
            <div className="mt-1 text-xs text-[#6b7280]">
              Click Select Clip in Step 3 or Step 4 to configure timeline placements.
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {totalDuration > 0 && placements.length > 0 && (
              <TimelineOverview
                title="Proposed Timeline Placement"
                totalDuration={totalDuration}
                items={placementsToTimelineItems(placements)}
                statusLabel={`${selectedClips.length} Clips Scheduled (${suggestedCount} Suggested, ${manualCount} Manual)`}
              />
            )}

            <div className="space-y-3">
              {placements.map((p, idx) => {
                const isManual = p.clip.source_type === "manual";
                const invalidRange = p.start >= p.end;
                return (
                  <div
                    key={`place-${p.clip.id}`}
                    className="grid gap-4 rounded-xl border border-[#1f2336] bg-[#0d0f17] p-4 md:grid-cols-12"
                  >
                    <div className="space-y-2 md:col-span-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#a78bfa]">
                          Clip {idx + 1} of {placements.length}: {p.clip.keyword || `#${p.clip.id}`}
                        </span>
                        <Badge variant={isManual ? "cyan" : "violet"}>
                          {isManual ? "MANUAL" : "AI SUGGESTED"}
                        </Badge>
                      </div>
                      <div className="text-xs text-[#8b90a7]">
                        {p.clip.user || "Pixabay"} • Video #{p.clip.id} ({p.clip.resolution})
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={isComposing}
                        onClick={() => handleRemoveClip(p.clip.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove Clip #{p.clip.id}
                      </Button>
                    </div>

                    <div className="space-y-3 md:col-span-7">
                      <div className="rounded-lg border border-[#1e2235] bg-[#12141e] p-2.5 text-xs italic text-[#d1d5db]">
                        {p.text || "Custom timeline placement"}
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-[#9ca3af]">
                            Start (seconds)
                          </label>
                          <Input
                            type="number"
                            step="0.5"
                            min={0}
                            value={p.start}
                            disabled={isComposing}
                            onChange={(e) =>
                              updatePlacementTime(
                                p.clip.id,
                                Math.max(0, Number(e.target.value) || 0),
                                p.end
                              )
                            }
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-[#9ca3af]">
                            End (seconds)
                          </label>
                          <Input
                            type="number"
                            step="0.5"
                            min={0.1}
                            value={p.end}
                            disabled={isComposing}
                            onChange={(e) =>
                              updatePlacementTime(
                                p.clip.id,
                                p.start,
                                Math.max(0.1, Number(e.target.value) || 0.1)
                              )
                            }
                          />
                        </div>
                      </div>
                      {invalidRange ? (
                        <div className="text-xs text-red-400">
                          Start timestamp must be strictly before End timestamp.
                        </div>
                      ) : (
                        <div className="flex justify-between font-mono text-xs text-[#a78bfa]">
                          <span>
                            Placement: {formatDuration(p.start)} → {formatDuration(p.end)}
                          </span>
                          <span>Duration: {(p.end - p.start).toFixed(1)}s</span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {brollComposeStatus === "completed" && (
              <div className="flex justify-end">
                <Button variant="emerald" size="sm" onClick={() => navigate("/preview")}>
                  Open Preview &amp; Export
                </Button>
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
