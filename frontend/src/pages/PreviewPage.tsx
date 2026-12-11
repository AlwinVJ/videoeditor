import { Link } from "react-router-dom";
import { ArrowLeft, CheckCircle2, Download, Film } from "lucide-react";
import { Card, CardHeader } from "@/components/common/Card";
import { Badge } from "@/components/common/Badge";
import { Button } from "@/components/common/Button";
import { StatusBanner } from "@/components/common/Alert";
import { VideoPlayer } from "@/components/preview/VideoPlayer";
import { useAppStore } from "@/store/useAppStore";
import { formatDuration, formatFileSize } from "@/utils/format";

export interface PreviewActionHandlers {
  onDownloadVideo: (videoId: string) => Promise<void>;
  onRefreshPreviewUrls: () => Promise<void>;
}

export function PreviewPage({ handlers }: { handlers?: PreviewActionHandlers }) {
  const { sourceVideo, processedVideo, brollOutputVideo, previewMode, setPreviewMode } =
    useAppStore();

  const activeProcessed = brollOutputVideo ?? processedVideo;

  if (!activeProcessed) {
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#2b2f48] bg-[#1a1c2a] text-[#10b981]">
            <Download className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-white">Preview &amp; Export</h1>
            <p className="text-sm text-[#8b90a7]">
              Review your rendered video and download the final output.
            </p>
          </div>
        </div>

        <Card className="py-12 text-center">
          <Film className="mx-auto mb-3 h-10 w-10 text-[#6b7280]" />
          <h2 className="text-lg font-semibold text-white">No Processed Video Available</h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-[#8b90a7]">
            Go to the Video Editor or AI B-roll Workspace to upload and process a video first.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link to="/editor">
              <Button variant="primary">Open Video Editor</Button>
            </Link>
            <Link to="/broll">
              <Button variant="secondary">Open AI B-roll</Button>
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#2b2f48] bg-[#1a1c2a] text-[#10b981]">
            <Download className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-white">Preview &amp; Export</h1>
            <p className="text-sm text-[#8b90a7]">
              Compare original vs processed footage and download from Backblaze B2.
            </p>
          </div>
        </div>

        <div className="inline-flex rounded-lg border border-[#282d44] bg-[#10121c] p-1">
          <button
            type="button"
            onClick={() => setPreviewMode("comparison")}
            className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
              previewMode === "comparison"
                ? "bg-[#7c5cfc] text-white"
                : "text-[#9ca3af] hover:text-white"
            }`}
          >
            Comparison
          </button>
          <button
            type="button"
            onClick={() => setPreviewMode("processed_only")}
            className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
              previewMode === "processed_only"
                ? "bg-[#7c5cfc] text-white"
                : "text-[#9ca3af] hover:text-white"
            }`}
          >
            Processed Only
          </button>
        </div>
      </div>

      {brollOutputVideo && (
        <StatusBanner
          variant="success"
          title="B-roll Video Generated Successfully!"
          description="Your selected stock footage cutaways have been placed onto the timeline."
        />
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-8">
          <CardHeader>
            <span className="text-base font-semibold text-white">Rendered Video Preview</span>
            <Badge variant="emerald">
              <CheckCircle2 className="h-3 w-3" />
              Ready for Export
            </Badge>
          </CardHeader>

          {previewMode === "comparison" && sourceVideo ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <VideoPlayer
                label="Original Video"
                src={sourceVideo.previewUrl}
                onRefreshUrl={handlers?.onRefreshPreviewUrls}
              />
              <VideoPlayer
                label="Processed Video"
                accent="emerald"
                src={activeProcessed.previewUrl}
                onRefreshUrl={handlers?.onRefreshPreviewUrls}
              />
            </div>
          ) : (
            <VideoPlayer
              label="Processed Video"
              accent="emerald"
              src={activeProcessed.previewUrl}
              onRefreshUrl={handlers?.onRefreshPreviewUrls}
            />
          )}
        </Card>

        <div className="space-y-4 lg:col-span-4">
          <Card>
            <h2 className="mb-4 text-base font-semibold text-white">File Details</h2>
            <dl className="space-y-2.5 text-sm">
              <div className="flex justify-between gap-2 border-b border-[#1f2336] pb-2">
                <dt className="text-[#8b90a7]">File Name</dt>
                <dd className="truncate font-medium text-[#f1f2f6]">
                  {activeProcessed.downloadFilename || activeProcessed.filename}
                </dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-[#1f2336] pb-2">
                <dt className="text-[#8b90a7]">File Size</dt>
                <dd className="font-medium text-[#f1f2f6]">
                  {formatFileSize(activeProcessed.sizeBytes)}
                </dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-[#1f2336] pb-2">
                <dt className="text-[#8b90a7]">Resolution</dt>
                <dd className="font-medium text-[#f1f2f6]">
                  {activeProcessed.metadata
                    ? `${activeProcessed.metadata.width}x${activeProcessed.metadata.height}`
                    : "—"}
                </dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-[#1f2336] pb-2">
                <dt className="text-[#8b90a7]">Duration</dt>
                <dd className="font-medium text-[#f1f2f6]">
                  {activeProcessed.metadata
                    ? formatDuration(activeProcessed.metadata.duration)
                    : "—"}
                </dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-[#1f2336] pb-2">
                <dt className="text-[#8b90a7]">Framerate</dt>
                <dd className="font-medium text-[#f1f2f6]">
                  {activeProcessed.metadata ? `${activeProcessed.metadata.fps} FPS` : "—"}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#8b90a7]">Format &amp; Codec</dt>
                <dd className="font-medium text-[#f1f2f6]">MP4 (H.264 / AAC)</dd>
              </div>
            </dl>

            <Button
              variant="primary"
              className="mt-5 w-full"
              onClick={() => handlers?.onDownloadVideo(activeProcessed.videoId)}
            >
              <Download className="h-4 w-4" />
              Download Processed Video
            </Button>
          </Card>

          <div className="grid grid-cols-2 gap-3">
            <Link to="/editor">
              <Button variant="outline" size="sm" className="w-full">
                <ArrowLeft className="h-3.5 w-3.5" />
                Editor
              </Button>
            </Link>
            <Link to="/broll">
              <Button variant="outline" size="sm" className="w-full">
                <ArrowLeft className="h-3.5 w-3.5" />
                AI B-roll
              </Button>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
