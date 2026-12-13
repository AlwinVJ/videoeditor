import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Download, Film, Trash2 } from "lucide-react";
import { Card } from "@/components/common/Card";
import { Badge } from "@/components/common/Badge";
import { Button } from "@/components/common/Button";
import { StatusBanner } from "@/components/common/Alert";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { VideoPlayer } from "@/components/preview/VideoPlayer";
import { useClearVideoWorkspace } from "@/hooks/useWorkflowHandlers";
import { useAppStore } from "@/store/useAppStore";
import { formatDuration, formatFileSize } from "@/utils/format";

export interface PreviewActionHandlers {
  onDownloadVideo: (videoId: string) => Promise<void>;
  onRefreshPreviewUrls: () => Promise<void>;
  onClearVideo?: () => Promise<void>;
}

export function PreviewPage({ handlers }: { handlers?: PreviewActionHandlers }) {
  const { clearVideoWorkspace } = useClearVideoWorkspace();
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

  const {
    sourceVideo,
    processedVideo,
    brollTargetVideo,
    brollOutputVideo,
    previewMode,
    uploadProgress,
    processingStatus,
    brollComposeStatus,
    videoDeleting,
    videoDeleteError,
    setPreviewMode,
    setVideoDeletingState,
  } = useAppStore();

  const activeProcessed = brollOutputVideo ?? processedVideo;
  const isBusy =
    uploadProgress !== null ||
    processingStatus === "queued" ||
    processingStatus === "processing" ||
    brollComposeStatus === "queued" ||
    brollComposeStatus === "processing";

  const handleConfirmClear = async () => {
    try {
      if (handlers?.onClearVideo) {
        await handlers.onClearVideo();
      } else {
        await clearVideoWorkspace();
      }
      setClearConfirmOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to delete video.";
      if (!useAppStore.getState().videoDeleteError) {
        setVideoDeletingState({ videoDeleteError: msg });
      }
    }
  };

  const handleDownload = async () => {
    if (!activeProcessed || !handlers) return;
    setDownloadError(null);
    setDownloading(true);
    try {
      await handlers.onDownloadVideo(activeProcessed.videoId);
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : "Download failed.");
    } finally {
      setDownloading(false);
    }
  };

  if (!activeProcessed) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">Preview</h1>
          <p className="mt-1 text-sm text-[#8D91A5]">
            Compare your original and processed video.
          </p>
        </div>

        <Card className="py-12 text-center">
          <Film className="mx-auto mb-3 h-10 w-10 text-[#555A77]" />
          <h2 className="text-lg font-semibold text-white">No Processed Video Available</h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-[#8D91A5]">
            Open the Video Editor or AI B-roll workspace to upload and process a video first.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link to="/editor">
              <Button variant="primary">Open Video Editor</Button>
            </Link>
            <Link to="/broll">
              <Button variant="secondary">Open AI B-roll</Button>
            </Link>
            {(sourceVideo || brollTargetVideo) && (
              <Button
                variant="danger"
                disabled={isBusy || videoDeleting}
                onClick={() => {
                  setVideoDeletingState({ videoDeleteError: null });
                  setClearConfirmOpen(true);
                }}
              >
                <Trash2 className="h-4 w-4" />
                {videoDeleting ? "Deleting..." : "Clear Video"}
              </Button>
            )}
          </div>
        </Card>

        <ConfirmDialog
          open={clearConfirmOpen}
          confirming={videoDeleting}
          errorMessage={videoDeleteError}
          onCancel={() => {
            setVideoDeletingState({ videoDeleteError: null });
            setClearConfirmOpen(false);
          }}
          onConfirm={handleConfirmClear}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header matching Reference Image 1 Bottom-Right */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">Preview</h1>
          <p className="mt-1 text-sm text-[#8D91A5]">
            Compare your original and processed video.
          </p>
        </div>

        {sourceVideo && (
          <div className="inline-flex rounded-lg border border-[#222436] bg-[#14151F] p-0.5">
            <button
              type="button"
              onClick={() => setPreviewMode("comparison")}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                previewMode === "comparison"
                  ? "bg-[#6D4AFF] text-white"
                  : "text-[#8D91A5] hover:text-white"
              }`}
            >
              Side-by-Side
            </button>
            <button
              type="button"
              onClick={() => setPreviewMode("processed_only")}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                previewMode === "processed_only"
                  ? "bg-[#6D4AFF] text-white"
                  : "text-[#8D91A5] hover:text-white"
              }`}
            >
              Processed Only
            </button>
          </div>
        )}
      </div>

      {brollOutputVideo && (
        <StatusBanner
          variant="success"
          title="Video Generated Successfully!"
          description="Your selected mixed-media sequence and B-roll assets have been rendered into the final video."
        />
      )}

      {downloadError && (
        <StatusBanner variant="error" title="Download failed" description={downloadError} />
      )}

      {/* Side-by-side Comparison Stage matching Reference Image 1 Bottom-Right */}
      {previewMode === "comparison" && sourceVideo ? (
        <div className="grid gap-5 md:grid-cols-2">
          <Card className="space-y-3 p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#D1D5DB]">Original Video</span>
              {sourceVideo.metadata && (
                <span className="font-mono text-[11px] text-[#7A7F99]">
                  {sourceVideo.metadata.width}×{sourceVideo.metadata.height} •{" "}
                  {formatDuration(sourceVideo.metadata.duration)}
                </span>
              )}
            </div>
            <VideoPlayer
              src={sourceVideo.previewUrl}
              onRefreshUrl={handlers?.onRefreshPreviewUrls}
            />
          </Card>

          <Card className="space-y-3 p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#C4B5FD]">Processed Video</span>
              {activeProcessed.metadata && (
                <span className="font-mono text-[11px] text-[#7A7F99]">
                  {activeProcessed.metadata.width}×{activeProcessed.metadata.height} •{" "}
                  {formatDuration(activeProcessed.metadata.duration)}
                </span>
              )}
            </div>
            <VideoPlayer
              src={activeProcessed.previewUrl}
              onRefreshUrl={handlers?.onRefreshPreviewUrls}
            />
          </Card>
        </div>
      ) : (
        <Card className="space-y-3 p-4">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-[#C4B5FD]">Processed Video</span>
            <Badge variant="emerald">Ready for Download</Badge>
          </div>
          <VideoPlayer
            src={activeProcessed.previewUrl}
            onRefreshUrl={handlers?.onRefreshPreviewUrls}
          />
        </Card>
      )}

      {/* File Details + Centered Download Bar matching Reference Image 1 Bottom-Right */}
      <Card className="flex flex-col items-center justify-between gap-4 sm:flex-row">
        <div className="min-w-0 space-y-1 text-center sm:text-left">
          <div className="truncate text-sm font-semibold text-white">
            {activeProcessed.downloadFilename || activeProcessed.filename}
          </div>
          <div className="flex flex-wrap justify-center gap-2 text-xs text-[#8D91A5] sm:justify-start">
            <span>{formatFileSize(activeProcessed.sizeBytes)}</span>
            {activeProcessed.metadata && (
              <>
                <span>•</span>
                <span>
                  {activeProcessed.metadata.width}×{activeProcessed.metadata.height}
                </span>
                <span>•</span>
                <span>{activeProcessed.metadata.fps} FPS</span>
              </>
            )}
            <span>•</span>
            <span>MP4 (H.264 / AAC)</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link to="/editor">
            <Button variant="outline" size="sm">
              <ArrowLeft className="h-3.5 w-3.5" />
              Editor
            </Button>
          </Link>
          <Link to="/broll">
            <Button variant="outline" size="sm">
              AI B-roll
            </Button>
          </Link>
          <Button
            variant="danger"
            size="sm"
            disabled={isBusy || videoDeleting || downloading}
            onClick={() => {
              setVideoDeletingState({ videoDeleteError: null });
              setClearConfirmOpen(true);
            }}
          >
            <Trash2 className="h-3.5 w-3.5" />
            {videoDeleting ? "Deleting..." : "Clear Video"}
          </Button>
          <Button
            variant="primary"
            disabled={downloading || videoDeleting}
            onClick={handleDownload}
          >
            <Download className="h-4 w-4" />
            {downloading ? "Generating URL..." : "Download Video"}
          </Button>
        </div>
      </Card>

      <ConfirmDialog
        open={clearConfirmOpen}
        confirming={videoDeleting}
        errorMessage={videoDeleteError}
        onCancel={() => {
          setVideoDeletingState({ videoDeleteError: null });
          setClearConfirmOpen(false);
        }}
        onConfirm={handleConfirmClear}
      />
    </div>
  );
}
