import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Download, RotateCcw, Sparkles, Trash2, Upload } from "lucide-react";
import { ProgressBar } from "@/components/common/Badge";
import { Button } from "@/components/common/Button";
import { StatusBanner } from "@/components/common/Alert";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { VideoDropzone } from "@/components/upload/VideoDropzone";
import { EffectControls } from "@/components/editor/EffectControls";
import { VideoPlayer } from "@/components/preview/VideoPlayer";
import { useClearVideoWorkspace } from "@/hooks/useWorkflowHandlers";
import { useAppStore } from "@/store/useAppStore";
import { GENERIC_ERROR_MESSAGE, toUserErrorMessage } from "@/utils/errors";
import { formatDuration, formatFileSize, formatUploadLimitLabel } from "@/utils/format";

export interface EditorActionHandlers {
  onUploadVideo: (file: File) => Promise<void>;
  onCancelVideoUpload?: () => void;
  onUploadBgImage: (file: File) => Promise<void>;
  onProcessVideo: () => Promise<void>;
  onRetryProcessingFromSource?: () => Promise<void>;
  onRetryProcessUpload?: () => Promise<void>;
  onDownloadProcessed: () => Promise<void>;
  onRefreshVideoUrls: () => Promise<void>;
  onClearVideo?: () => Promise<void>;
}

const EFFECT_HELPER_LABELS: Record<string, string> = {
  blur: "Blur background",
  replace: "Custom background",
  white: "White background",
  none: "Keep original",
};

export function EditorPage({ handlers }: { handlers?: EditorActionHandlers }) {
  const navigate = useNavigate();
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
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
    processingUploadRetryable,
    processingInterrupted,
    processingCanRetryFromSource,
    settingsChangedSinceProcess,
    videoDeleting,
    videoDeleteError,
    setBackgroundImage,
    setEffect,
    setBlurLevel,
    setPreviewMode,
    setVideoDeletingState,
    setBrollTargetVideo,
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
      setLocalError(toUserErrorMessage(err, "editorUploadVideo"));
    }
  };

  const handleBgSelected = async (file: File) => {
    setLocalError(null);
    if (!handlers) return;
    try {
      setBgUploadProgress(10);
      await handlers.onUploadBgImage(file);
    } catch (err) {
      setLocalError(toUserErrorMessage(err, "editorUploadBg"));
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
      setLocalError(toUserErrorMessage(err, "editorDownload"));
    } finally {
      setDownloading(false);
    }
  };

  const handleResetSettings = () => {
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
      const msg = toUserErrorMessage(err, "editorClearVideo");
      if (!useAppStore.getState().videoDeleteError) {
        setVideoDeletingState({ videoDeleteError: msg });
      }
    }
  };

  const handleContinueToBroll = () => {
    if (processedVideo) {
      transferProcessedToBroll();
    } else if (sourceVideo) {
      setBrollTargetVideo(sourceVideo);
    }
    navigate("/broll");
  };

  const activeStageVideo =
    processedVideo && previewMode === "processed_only"
      ? processedVideo
      : sourceVideo ?? processedVideo;

  const displayTitle = sourceVideo
    ? sourceVideo.filename.replace(/\.[^.]+$/, "")
    : "Upload Video";

  const metaSummary = activeStageVideo?.metadata
    ? `${activeStageVideo.metadata.width} × ${activeStageVideo.metadata.height} · ${activeStageVideo.metadata.fps} fps · ${formatDuration(activeStageVideo.metadata.duration)}`
    : activeStageVideo
      ? formatFileSize(activeStageVideo.sizeBytes)
      : undefined;

  return (
    <div className="space-y-6">
      {localError && <StatusBanner variant="error" title={GENERIC_ERROR_MESSAGE} />}

      {/* Three-column Studio Grid matching Reference 2 (Sidebar in AppLayout + Central Stage + Right Panel) */}
      <div className="grid gap-8 lg:grid-cols-12">
        {/* Central Video Workspace */}
        <div className="space-y-5 lg:col-span-8">
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#211C18] pb-4">
            <div className="min-w-0">
              <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#8C8277]">
                VIDEO EDITOR
              </div>
              <h1 className="mt-1 truncate font-editorial text-4xl text-[#F2EEE8]">
                {displayTitle}
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {processedVideo && (
                <div className="inline-flex rounded-full border border-[#29231F] bg-[#141210] p-0.5">
                  <button
                    type="button"
                    onClick={() => setPreviewMode("comparison")}
                    className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                      previewMode === "comparison"
                        ? "bg-[#F2EEE8] text-[#140E0A]"
                        : "text-[#A49B91] hover:text-[#F2EEE8]"
                    }`}
                  >
                    Original
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode("processed_only")}
                    className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                      previewMode === "processed_only"
                        ? "bg-[#F2EEE8] text-[#140E0A]"
                        : "text-[#A49B91] hover:text-[#F2EEE8]"
                    }`}
                  >
                    Processed
                  </button>
                </div>
              )}

              {sourceVideo && (
                <>
                  <input
                    ref={replaceInputRef}
                    type="file"
                    accept=".mp4,.mov,.avi,video/mp4,video/quicktime,video/x-msvideo"
                    className="hidden"
                    disabled={isBusy || isUploading || videoDeleting}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleVideoSelected(file);
                      e.target.value = "";
                    }}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={isBusy || isUploading || videoDeleting}
                    onClick={() => replaceInputRef.current?.click()}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Replace video
                  </Button>
                </>
              )}
            </div>
          </div>

          {!sourceVideo ? (
            <div className="space-y-4">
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
                selectedFile={null}
                onFileSelected={handleVideoSelected}
              />

              {!isUploading && processingStatus === "idle" && (
                <StatusBanner
                  variant="info"
                  title="Upload a video to get started."
                  description="Once uploaded, choose a background treatment on the right and click Process Video."
                />
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <VideoPlayer
                src={activeStageVideo?.previewUrl ?? null}
                videoId={activeStageVideo?.videoId ?? null}
                badgeLabel={
                  processedVideo && previewMode === "processed_only" ? "PROCESSED" : "ORIGINAL"
                }
                showTransportBar
                filename={activeStageVideo?.filename}
                metadataLine={metaSummary}
                onRefreshUrl={handlers?.onRefreshVideoUrls}
              />

              {isUploading && (
                <div className="space-y-2 rounded-xl border border-[#29231F] bg-[#141210] p-3.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#F2EEE8]">
                      {uploadStatusMessage || "Uploading replacement video..."}
                    </span>
                    <span className="font-mono text-[#FF8847]">{uploadProgress}%</span>
                  </div>
                  <ProgressBar value={uploadProgress ?? 0} />
                </div>
              )}

              {settingsChangedSinceProcess && processingStatus === "idle" && (
                <StatusBanner
                  variant="info"
                  title="Edit settings changed"
                  description="Your previous output no longer reflects the active settings. Click Process Video to reprocess."
                />
              )}

              {(isBusy || isCompleted || processingStatus === "failed") && (
                <div className="space-y-3 rounded-xl border border-[#29231F] bg-[#12100E] p-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#F2EEE8]">
                      {EFFECT_HELPER_LABELS[effect]}
                      {processedVideo ? ` · Output ${formatFileSize(processedVideo.sizeBytes)}` : ""}
                    </span>
                    <span className="font-mono text-[#FF8847]">{processingProgress}%</span>
                  </div>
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
                    <div className="space-y-3">
                      <StatusBanner
                        variant="success"
                        title="Processing complete!"
                        description="Your processed video is ready to preview, download, or enhance with AI B-roll."
                      />
                      {processedVideo && (
                        <div className="flex flex-wrap items-center gap-2.5">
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
                            onClick={() => navigate("/preview")}
                          >
                            Open Preview
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                  {processingStatus === "failed" && (
                    <div className="space-y-2.5">
                      <StatusBanner
                        variant="error"
                        title={
                          processingInterrupted
                            ? "Processing interrupted before completion"
                            : GENERIC_ERROR_MESSAGE
                        }
                        description={
                          processingInterrupted
                            ? "Server processing stopped before finishing. Your original uploaded video and settings are preserved — click Retry Processing to start a new attempt from the beginning."
                            : undefined
                        }
                      />
                      <div className="flex flex-wrap justify-end gap-2">
                        {processingUploadRetryable && handlers?.onRetryProcessUpload && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => handlers.onRetryProcessUpload?.()}
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Retry Upload
                          </Button>
                        )}
                        {!processingUploadRetryable &&
                          (processingCanRetryFromSource || processingInterrupted) && (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() =>
                                handlers?.onRetryProcessingFromSource
                                  ? handlers.onRetryProcessingFromSource()
                                  : handlers?.onProcessVideo()
                              }
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Retry Processing
                            </Button>
                          )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {!isBusy && !isCompleted && processingStatus !== "failed" && (
                <p className="text-center text-xs text-[#8C8277]">
                  Selected:{" "}
                  <strong className="font-medium text-[#F2EEE8]">
                    {EFFECT_HELPER_LABELS[effect]}
                  </strong>
                  . The preview updates after you process the video.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Right Controls Column matching Reference 2 */}
        <aside className="flex flex-col justify-between gap-6 border-t border-[#211C18] pt-6 lg:col-span-4 lg:border-l lg:border-t-0 lg:pl-7 lg:pt-0">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#8C8277]">
                Edit Settings
              </span>
              {sourceVideo && (
                <button
                  type="button"
                  disabled={isBusy || isUploading || videoDeleting}
                  onClick={handleResetSettings}
                  className="inline-flex items-center gap-1 text-[11px] text-[#8C8277] transition-colors hover:text-[#F2EEE8] disabled:opacity-45"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset
                </button>
              )}
            </div>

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

          {/* Bottom Action Area matching Reference 2 */}
          <div className="space-y-3 border-t border-[#211C18] pt-5">
            <Button
              variant="primary"
              size="lg"
              className="w-full"
              disabled={!canProcess}
              onClick={handleProcessClick}
            >
              <Sparkles className="h-4 w-4" />
              {isUploading
                ? "Uploading Video..."
                : isBusy
                  ? processingStage === "uploading"
                    ? "Uploading Output..."
                    : "Processing..."
                  : isCompleted
                    ? "Processed"
                    : "Process Video"}
            </Button>

            <div className="flex items-center justify-between gap-2 pt-1 text-xs">
              <button
                type="button"
                disabled={!sourceVideo || isBusy || isUploading || videoDeleting}
                onClick={() => {
                  setVideoDeletingState({ videoDeleteError: null });
                  setClearConfirmOpen(true);
                }}
                className="inline-flex items-center gap-1.5 text-[#8C8277] transition-colors hover:text-red-300 disabled:pointer-events-none disabled:opacity-35"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear Video
              </button>

              <button
                type="button"
                disabled={isBusy}
                onClick={handleContinueToBroll}
                className="inline-flex items-center gap-1.5 font-medium text-[#A49B91] transition-colors hover:text-[#FF8847] disabled:pointer-events-none disabled:opacity-35"
              >
                Next: AI B-roll
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </aside>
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
