import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Cpu, Download, Film, Play } from "lucide-react";
import { Card, CardHeader, StepBadge } from "@/components/common/Card";
import { Button } from "@/components/common/Button";
import { ProgressBar } from "@/components/common/Badge";
import { StatusBanner } from "@/components/common/Alert";
import { VideoDropzone } from "@/components/upload/VideoDropzone";
import { EffectControls } from "@/components/editor/EffectControls";
import { VideoPlayer } from "@/components/preview/VideoPlayer";
import { useAppStore } from "@/store/useAppStore";

export interface EditorActionHandlers {
  onUploadVideo: (file: File) => Promise<void>;
  onUploadBgImage: (file: File) => Promise<void>;
  onProcessVideo: () => Promise<void>;
  onDownloadProcessed: () => Promise<void>;
  onRefreshVideoUrls: () => Promise<void>;
}

export function EditorPage({ handlers }: { handlers?: EditorActionHandlers }) {
  const navigate = useNavigate();
  const [bgUploadProgress, setBgUploadProgress] = useState<number | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const {
    sourceVideo,
    processedVideo,
    backgroundImage,
    effect,
    blurLevel,
    previewMode,
    uploadProgress,
    processingStatus,
    processingProgress,
    processingMessage,
    processingError,
    setSourceVideo,
    setBackgroundImage,
    setEffect,
    setBlurLevel,
    setPreviewMode,
    transferProcessedToBroll,
  } = useAppStore();

  const isBusy = processingStatus === "queued" || processingStatus === "processing";

  const handleVideoSelected = async (file: File) => {
    setLocalError(null);
    if (!handlers) return;
    try {
      await handlers.onUploadVideo(file);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Upload failed");
    }
  };

  const handleBgSelected = async (file: File) => {
    setLocalError(null);
    if (!handlers) return;
    try {
      setBgUploadProgress(10);
      await handlers.onUploadBgImage(file);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Background image upload failed");
    } finally {
      setBgUploadProgress(null);
    }
  };

  const handleProcessClick = async () => {
    setLocalError(null);
    if (!handlers) return;
    await handlers.onProcessVideo();
  };

  const handleDownloadClick = async () => {
    setLocalError(null);
    if (!handlers) return;
    await handlers.onDownloadProcessed();
  };

  const handleContinueToBroll = () => {
    transferProcessedToBroll();
    navigate("/broll");
  };

  return (
    <div className="space-y-6">
      {/* Main Page Header */}
      <div className="flex items-center gap-4">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#2b2f48] bg-[#1a1c2a]">
          <Film className="h-5 w-5 text-[#a78bfa]" />
        </div>
        <div>
          <h1 className="text-2xl font-bold leading-tight tracking-tight text-white">AIdeo</h1>
          <p className="mt-1 text-sm text-[#8b90a7]">
            AI-Powered Video Editing Application
          </p>
        </div>
      </div>

      {localError && (
        <StatusBanner variant="error" title="Action Failed" description={localError} />
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left Column: 1. Upload Video & 2. Edit Settings */}
        <div className="space-y-5 lg:col-span-5">
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2.5">
                <StepBadge step={1} />
                <h2 className="text-base font-semibold text-white">Upload Video</h2>
              </div>
            </CardHeader>
            <VideoDropzone
              accept=".mp4,.mov,.avi,video/mp4,video/quicktime,video/x-msvideo"
              title="Upload your video"
              subtitle="Drag and drop MP4, MOV, or AVI"
              buttonLabel="Choose Video"
              disabled={isBusy}
              uploadProgress={uploadProgress}
              selectedFile={
                sourceVideo
                  ? {
                      filename: sourceVideo.filename,
                      sizeBytes: sourceVideo.sizeBytes,
                      duration: sourceVideo.metadata?.duration,
                    }
                  : null
              }
              onFileSelected={handleVideoSelected}
              onClear={() => setSourceVideo(null)}
            />
          </Card>

          <Card>
            <CardHeader>
              <div className="flex items-center gap-2.5">
                <StepBadge step={2} />
                <h2 className="text-base font-semibold text-white">Edit Settings</h2>
              </div>
            </CardHeader>
            <EffectControls
              effect={effect}
              blurLevel={blurLevel}
              backgroundImage={backgroundImage}
              bgUploadProgress={bgUploadProgress}
              disabled={isBusy}
              onEffectChange={setEffect}
              onBlurLevelChange={setBlurLevel}
              onBackgroundImageSelected={handleBgSelected}
              onBackgroundImageClear={() => setBackgroundImage(null)}
            />
          </Card>
        </div>

        {/* Right Column: 3. Preview, Processing, Actions */}
        <div className="space-y-5 lg:col-span-7">
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2.5">
                <StepBadge step={3} />
                <h2 className="text-base font-semibold text-white">Preview</h2>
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
            </CardHeader>

            {previewMode === "comparison" ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <VideoPlayer
                  label="Original"
                  src={sourceVideo?.previewUrl ?? null}
                  emptyMessage="Upload a video to view original."
                  onRefreshUrl={handlers?.onRefreshVideoUrls}
                />
                <VideoPlayer
                  label="Processed"
                  accent="violet"
                  src={processedVideo?.previewUrl ?? null}
                  emptyMessage={
                    sourceVideo
                      ? "Click 'Process Video' to generate preview."
                      : "Processed video will appear here."
                  }
                  onRefreshUrl={handlers?.onRefreshVideoUrls}
                />
              </div>
            ) : (
              <VideoPlayer
                label="Processed"
                accent="violet"
                src={processedVideo?.previewUrl ?? null}
                emptyMessage={
                  sourceVideo
                    ? "Click 'Process Video' below to generate the processed output."
                    : "Upload and process a video to preview."
                }
                onRefreshUrl={handlers?.onRefreshVideoUrls}
              />
            )}
          </Card>

          <Card>
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Cpu className="h-4 w-4 text-[#a78bfa]" />
                Processing
              </div>
              <span className="font-mono text-xs text-[#a78bfa]">{processingProgress}%</span>
            </div>

            <ProgressBar value={processingProgress} className="mb-3" />

            {processingStatus === "completed" && (
              <StatusBanner
                variant="success"
                title="Processing complete!"
                description="Your video is ready to preview and download."
              />
            )}
            {(processingStatus === "processing" || processingStatus === "queued") && (
              <StatusBanner
                variant="processing"
                title={`Processing video... ${processingProgress}%`}
                description={processingMessage || "Applying AI background segmentation and effects."}
              />
            )}
            {processingStatus === "failed" && (
              <StatusBanner
                variant="error"
                title="Processing failed"
                description={processingError || "An unexpected processing error occurred."}
              />
            )}

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <Button
                variant="primary"
                disabled={!sourceVideo || isBusy || (effect === "replace" && !backgroundImage)}
                onClick={handleProcessClick}
              >
                <Play className="h-4 w-4" />
                {isBusy ? "Processing..." : "Process Video"}
              </Button>
              <Button
                variant="secondary"
                disabled={!processedVideo || isBusy}
                onClick={handleDownloadClick}
              >
                <Download className="h-4 w-4" />
                Download Video
              </Button>
            </div>

            <Button
              variant="outline"
              className="mt-3 w-full"
              disabled={!processedVideo || isBusy}
              onClick={handleContinueToBroll}
            >
              Continue with B-roll Editing
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Card>
        </div>
      </div>
    </div>
  );
}
