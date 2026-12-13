import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Download, RotateCcw, Sparkles } from "lucide-react";
import { Card } from "@/components/common/Card";
import { Badge, ProgressBar } from "@/components/common/Badge";
import { Button } from "@/components/common/Button";
import { StatusBanner } from "@/components/common/Alert";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { VideoDropzone } from "@/components/upload/VideoDropzone";
import { EffectControls } from "@/components/editor/EffectControls";
import { VideoPlayer } from "@/components/preview/VideoPlayer";
import { useClearVideoWorkspace } from "@/hooks/useWorkflowHandlers";
import { useAppStore } from "@/store/useAppStore";
import { formatDuration, formatFileSize, formatUploadLimitLabel } from "@/utils/format";

export interface EditorActionHandlers {
  onUploadVideo: (file: File) => Promise<void>;
  onCancelVideoUpload?: () => void;
  onUploadBgImage: (file: File) => Promise<void>;
  onProcessVideo: () => Promise<void>;
  onRetryProcessUpload?: () => Promise<void>;
  onDownloadProcessed: () => Promise<void>;
  onRefreshVideoUrls: () => Promise<void>;
  onClearVideo?: () => Promise<void>;
}

const EFFECT_LABELS: Record<string, string> = {
  blur: "Blur Background",
  replace: "Replace Background",
  white: "White Background",
  none: "None",
};

export function EditorPage({ handlers }: { handlers?: EditorActionHandlers }) {
  const navigate = useNavigate();
  const { clearVideoWorkspace } = useClearVideoWorkspace();
  const [bgUploadProgress, setBgUploadProgress] = useState<number | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

  const {
    backendHealth,
    limitsConfig,
    sourceVideo,
    processedVideo,
    backgroundImage,
    effect,
    blurLevel,
    previewMode,
    uploadProgress,
    uploadStatusMessage,
    processingStatus,
    processingStage,
    processingProgress,
    processingMessage,
    processingError,
    processingUploadRetryable,
    settingsChangedSinceProcess,
    videoDeleting,
    videoDeleteError,
    setBackgroundImage,
    setEffect,
    setBlurLevel,
    setPreviewMode,
    setVideoDeletingState,
    transferProcessedToBroll,
  } = useAppStore();

  const activeLimits = limitsConfig ?? backendHealth?.limits;
  const maxUploadMb = activeLimits?.max_upload_size_mb ?? 1024;
  const maxUploadBytes = activeLimits?.max_upload_size_bytes ?? maxUploadMb * 1024 * 1024;
  const maxUploadLabel = formatUploadLimitLabel(maxUploadMb, activeLimits?.max_upload_size_display);
  const isUploading = uploadProgress !== null;
  const isBusy = processingStatus === "queued" || processingStatus === "processing";
  const isCompleted = processingStatus === "completed";
  const canProcess =
    Boolean(sourceVideo) &&
    !isUploading &&
    !isBusy &&
    !isCompleted &&
    !videoDeleting &&
    !(effect === "replace" && !backgroundImage);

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
    setDownloading(true);
    try {
      await handlers.onDownloadProcessed();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Download failed");
    } finally {
      setDownloading(false);
    }
  };

  const handleResetEditor = () => {
    setLocalError(null);
    setEffect("blur");
    setBlurLevel("medium");
    setBackgroundImage(null);
  };

  const handleConfirmClearVideo = async () => {
    setLocalError(null);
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

  const handleContinueToBroll = () => {
    transferProcessedToBroll();
    navigate("/broll");
  };

  const activeStageVideo = processedVideo ?? sourceVideo;

  return (
    <div className="space-y-6">
      {/* Header matching Reference Image 1 (Video Editor) */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
            Video Editor
          </h1>
          <p className="mt-1 text-sm text-[#8D91A5]">
            Upload your video and customize the background effects.
          </p>
        </div>

        {activeStageVideo?.metadata && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#8D91A5]">
            <Badge variant="neutral">
              {activeStageVideo.metadata.width}×{activeStageVideo.metadata.height}
            </Badge>
            <Badge variant="neutral">{formatDuration(activeStageVideo.metadata.duration)}</Badge>
            <Badge variant="neutral">{activeStageVideo.metadata.fps} FPS</Badge>
          </div>
        )}
      </div>

      {localError && (
        <StatusBanner variant="error" title="Action Failed" description={localError} />
      )}

      {/* Main Studio Grid matching Reference Image 1 Top-Right */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left Control Column: Upload Video + Effect Controls */}
        <div className="lg:col-span-4">
          <Card className="space-y-6">
            <div className="space-y-2.5">
              <h2 className="text-sm font-semibold text-white">Upload Video</h2>
              <VideoDropzone
                accept=".mp4,.mov,.avi,video/mp4,video/quicktime,video/x-msvideo"
                allowedExtensions={[".mp4", ".mov", ".avi"]}
                maxSizeMb={maxUploadMb}
                maxSizeBytes={maxUploadBytes}
                maxSizeDisplay={maxUploadLabel}
                title="Drag & drop your video here"
                subtitle={`or click to browse • MP4, MOV, AVI up to ${maxUploadLabel}`}
                buttonLabel="Browse Files"
                disabled={isBusy || videoDeleting}
                uploadProgress={uploadProgress}
                uploadStatusText={uploadStatusMessage}
                onCancelUpload={handlers?.onCancelVideoUpload}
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
                onClear={() => {
                  setVideoDeletingState({ videoDeleteError: null });
                  setClearConfirmOpen(true);
                }}
              />
            </div>

            <div className="border-t border-[#1E202E] pt-5">
              <h2 className="mb-3 text-sm font-semibold text-white">Edit Settings</h2>
              <EffectControls
                effect={effect}
                blurLevel={blurLevel}
                backgroundImage={backgroundImage}
                bgUploadProgress={bgUploadProgress}
                disabled={isBusy || videoDeleting}
                onEffectChange={setEffect}
                onBlurLevelChange={setBlurLevel}
                onBackgroundImageSelected={handleBgSelected}
                onBackgroundImageClear={() => setBackgroundImage(null)}
              />
            </div>
          </Card>
        </div>

        {/* Center/Right Preview Stage + Processing & Actions */}
        <div className="space-y-4 lg:col-span-8">
          <Card className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-white">
                  {processedVideo && previewMode === "processed_only"
                    ? "Processed Video"
                    : processedVideo
                      ? "Original vs Processed"
                      : "Video Preview"}
                </span>
                {processedVideo && <Badge variant="emerald">Processed Ready</Badge>}
              </div>

              {processedVideo && (
                <div className="inline-flex rounded-lg border border-[#222436] bg-[#0E0F17] p-0.5">
                  <button
                    type="button"
                    onClick={() => setPreviewMode("processed_only")}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      previewMode === "processed_only"
                        ? "bg-[#6D4AFF] text-white"
                        : "text-[#8D91A5] hover:text-white"
                    }`}
                  >
                    Single View
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode("comparison")}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      previewMode === "comparison"
                        ? "bg-[#6D4AFF] text-white"
                        : "text-[#8D91A5] hover:text-white"
                    }`}
                  >
                    Comparison
                  </button>
                </div>
              )}
            </div>

            {processedVideo && previewMode === "comparison" ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <VideoPlayer
                  label="Original"
                  src={sourceVideo?.previewUrl ?? null}
                  onRefreshUrl={handlers?.onRefreshVideoUrls}
                />
                <VideoPlayer
                  label="Processed"
                  accent="violet"
                  src={processedVideo.previewUrl}
                  onRefreshUrl={handlers?.onRefreshVideoUrls}
                />
              </div>
            ) : (
              <VideoPlayer
                src={activeStageVideo?.previewUrl ?? null}
                emptyMessage="Upload a video on the left to preview playback."
                onRefreshUrl={handlers?.onRefreshVideoUrls}
              />
            )}
          </Card>

          {/* Processing Status + Action Controls */}
          <Card className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2 text-[#8D91A5]">
                <span>
                  Effect: <strong className="text-white">{EFFECT_LABELS[effect]}</strong>
                </span>
                {effect === "blur" && (
                  <span>
                    • Strength: <strong className="capitalize text-white">{blurLevel}</strong>
                  </span>
                )}
                {processedVideo && (
                  <span>
                    • Output: <strong className="text-white">{formatFileSize(processedVideo.sizeBytes)}</strong>
                  </span>
                )}
              </div>
              <span className="font-mono font-semibold text-[#9B82FF]">
                {processingProgress}%
              </span>
            </div>

            {!sourceVideo && !isUploading && processingStatus === "idle" && (
              <StatusBanner
                variant="info"
                title="Upload a video to get started."
                description="Once your video finishes uploading to Backblaze B2, you can configure effects and start processing."
              />
            )}

            {sourceVideo && settingsChangedSinceProcess && processingStatus === "idle" && (
              <StatusBanner
                variant="info"
                title="Edit settings changed"
                description="Your previous output no longer reflects the active settings. Click Process Video to reprocess."
              />
            )}

            {(isBusy || isCompleted || processingStatus === "failed") && (
              <div className="space-y-2.5">
                <ProgressBar value={processingProgress} />

                {isBusy && (
                  <StatusBanner
                    variant="processing"
                    title={
                      processingStage === "uploading"
                        ? "Uploading processed video..."
                        : processingStage === "verifying"
                          ? "Verifying cloud upload..."
                          : `Processing video... ${processingProgress}%`
                    }
                    description={processingMessage}
                  />
                )}
                {isCompleted && (
                  <StatusBanner
                    variant="success"
                    title="Processing complete!"
                    description="Your processed video is ready to preview, download, or enhance with AI B-roll."
                  />
                )}
                {processingStatus === "failed" && (
                  <div className="space-y-2">
                    <StatusBanner
                      variant="error"
                      title={
                        processingUploadRetryable
                          ? "Cloud storage upload failed"
                          : "Processing failed"
                      }
                      description={processingError || "An unexpected error occurred."}
                    />
                    {processingUploadRetryable && handlers?.onRetryProcessUpload && (
                      <div className="flex justify-end">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => handlers.onRetryProcessUpload?.()}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Retry Cloud Upload
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                {processedVideo && (
                  <>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={isBusy || downloading}
                      onClick={handleDownloadClick}
                    >
                      <Download className="h-3.5 w-3.5" />
                      {downloading ? "Preparing..." : "Download Video"}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={isBusy}
                      onClick={handleContinueToBroll}
                    >
                      <Sparkles className="h-3.5 w-3.5 text-[#9B82FF]" />
                      Add AI B-roll
                    </Button>
                  </>
                )}
              </div>

              <div className="ml-auto flex items-center gap-2.5">
                <Button
                  variant="secondary"
                  disabled={!sourceVideo || isBusy || isUploading || videoDeleting}
                  onClick={handleResetEditor}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset
                </Button>
                <Button
                  variant="primary"
                  disabled={!canProcess}
                  onClick={handleProcessClick}
                >
                  {isUploading
                    ? "Uploading Video..."
                    : isBusy
                      ? processingStage === "uploading"
                        ? "Uploading Output..."
                        : "Processing..."
                      : isCompleted
                        ? "Processed"
                        : "Process Video"}
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={clearConfirmOpen}
        confirming={videoDeleting}
        errorMessage={videoDeleteError}
        onCancel={() => {
          setVideoDeletingState({ videoDeleteError: null });
          setClearConfirmOpen(false);
        }}
        onConfirm={handleConfirmClearVideo}
      />
    </div>
  );
}
