import { useCallback, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useAppStore } from "@/store/useAppStore";
import { GENERIC_ERROR_MESSAGE, logDiagnosticError, toUserErrorMessage } from "@/utils/errors";
import { ApiRequestError, isTransientConnectionError } from "@/services/apiClient";
import { UploadCancelledError, uploadAssetToB2 } from "@/services/uploadService";
import {
  getLatestProcessingJobForVideo,
  getProcessingStatus,
  retryProcessingFromSource,
  retryProcessingUpload,
  startVideoProcessing,
} from "@/services/processingService";
import {
  deleteStoredVideo,
  downloadVideoAsset,
  getVideoDetail,
  getVideoDownloadUrl,
  resetCloudWorkspace,
} from "@/services/videoService";
import {
  calculatePlacements,
  generateKeywords,
  getBrollJobStatus,
  retryBrollUpload,
  searchManualStock,
  searchSuggestedStock,
  startBrollCompose,
  startMixedMediaProcess,
  startTranscriptionJob,
  validateMixedMediaTimeline,
} from "@/services/brollService";
import type { EditorActionHandlers } from "@/pages/EditorPage";
import type { BrollActionHandlers } from "@/pages/BrollPage";
import type { PreviewActionHandlers } from "@/pages/PreviewPage";

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const activePollKeys = new Set<string>();

async function waitForOnlineOrAbort(shouldContinue: () => boolean): Promise<boolean> {
  if (!shouldContinue()) return false;
  if (useAppStore.getState().isOnline) return true;
  return new Promise<boolean>((resolve) => {
    if (typeof window === "undefined") {
      resolve(false);
      return;
    }
    let timer: ReturnType<typeof setInterval> | null = null;
    const cleanup = () => {
      window.removeEventListener("online", onOnline);
      if (timer) clearInterval(timer);
    };
    const onOnline = () => {
      cleanup();
      resolve(shouldContinue());
    };
    window.addEventListener("online", onOnline);
    timer = setInterval(() => {
      if (!shouldContinue()) {
        cleanup();
        resolve(false);
      } else if (useAppStore.getState().isOnline) {
        cleanup();
        resolve(true);
      }
    }, 500);
  });
}

async function applyProcessingStatusUpdate(jobId: string, latest: Awaited<ReturnType<typeof getProcessingStatus>>) {
  const { setProcessingState, setProcessedVideo, setNetworkState } = useAppStore.getState();
  setNetworkState({ connectionPaused: false });

  const hasError = latest.status === "failed" || Boolean(latest.error);
  if (hasError && latest.error) {
    logDiagnosticError("processingJob", latest.error, { jobId });
  }

  const interrupted = Boolean(latest.interrupted);
  const failureMessage = interrupted
    ? "Processing was interrupted before completion. Processing must restart from the original uploaded video."
    : GENERIC_ERROR_MESSAGE;

  setProcessingState({
    processingJobId: latest.job_id,
    processingStatus: latest.status,
    processingStage: latest.stage ?? null,
    processingProgress: latest.progress,
    processingMessage: hasError ? failureMessage : latest.message,
    processingError: hasError ? failureMessage : null,
    processingUploadRetryable: Boolean(latest.upload_retryable),
    processingInterrupted: interrupted,
    processingCanRetryFromSource: Boolean(latest.can_retry_from_source),
  });

  if (latest.status === "completed" && latest.output_video_id) {
    if (latest.output_persisted === false || latest.preview_available === false) {
      const msg = latest.delivery_error || "Processed video is unavailable in cloud storage.";
      logDiagnosticError("processingDelivery", msg, { jobId, outputVideoId: latest.output_video_id });
      setProcessingState({
        processingError: GENERIC_ERROR_MESSAGE,
      });
      return;
    }
    try {
      const detail = await getVideoDetail(latest.output_video_id);
      setProcessedVideo({
        videoId: detail.video_id,
        objectKey: detail.filename,
        filename: detail.filename,
        downloadFilename: detail.download_filename,
        sizeBytes: detail.size_bytes,
        contentType: detail.content_type,
        previewUrl: detail.preview_url,
        metadata: detail.metadata,
        isProcessed: true,
        sourceVideoId: detail.source_video_id,
        effectApplied: detail.effect_applied,
      });
    } catch (err) {
      if (isTransientConnectionError(err)) {
        throw err;
      }
      logDiagnosticError("processingVideoDetail", err, { jobId, outputVideoId: latest.output_video_id });
      setProcessingState({
        processingError: toUserErrorMessage(err, "fetchProcessedVideoDetail"),
      });
    }
  }
}

export async function runResilientProcessingPoll(jobId: string, immediateFirstCheck = false): Promise<void> {
  const key = `video:${jobId}`;
  if (activePollKeys.has(key)) return;
  activePollKeys.add(key);

  const shouldContinue = () => useAppStore.getState().processingJobId === jobId;
  let retryDelayMs = 1200;

  try {
    let first = immediateFirstCheck;
    while (shouldContinue()) {
      if (!first) {
        await sleep(retryDelayMs);
      }
      first = false;
      if (!shouldContinue()) break;

      const onlineReady = await waitForOnlineOrAbort(shouldContinue);
      if (!onlineReady || !shouldContinue()) break;

      try {
        const latest = await getProcessingStatus(jobId);
        retryDelayMs = 1200;
        if (!shouldContinue()) break;
        await applyProcessingStatusUpdate(jobId, latest);
        if (latest.status === "completed" || latest.status === "failed") {
          break;
        }
      } catch (err) {
        if (!shouldContinue()) break;
        if (isTransientConnectionError(err)) {
          useAppStore.getState().setNetworkState({ connectionPaused: true });
          retryDelayMs = Math.min(5000, retryDelayMs === 1200 ? 2500 : retryDelayMs + 1000);
          continue;
        }
        const status = err instanceof ApiRequestError ? err.status : undefined;
        const isNotFound = status === 404;
        const hasSource = Boolean(useAppStore.getState().sourceVideo);
        useAppStore.getState().setNetworkState({ connectionPaused: false });
        useAppStore.getState().setProcessingState({
          processingStatus: "failed",
          processingStage: isNotFound ? "interrupted" : "failed",
          processingInterrupted: isNotFound,
          processingCanRetryFromSource: isNotFound && hasSource,
          processingMessage: isNotFound
            ? "Processing session interrupted on server. Retry from your uploaded video."
            : GENERIC_ERROR_MESSAGE,
          processingError: isNotFound
            ? "Processing session was interrupted and must restart from the original uploaded video."
            : toUserErrorMessage(err, "pollProcessingJob"),
          processingUploadRetryable: false,
        });
        break;
      }
    }
  } finally {
    activePollKeys.delete(key);
  }
}

export async function runResilientBrollPoll(
  jobId: string,
  mode: "transcription" | "compose",
  onCompletedNavigate?: () => void,
  immediateFirstCheck = false
): Promise<void> {
  const key = `${mode}:${jobId}`;
  if (activePollKeys.has(key)) return;
  activePollKeys.add(key);

  const shouldContinue = () =>
    mode === "transcription"
      ? useAppStore.getState().brollTranscriptionJobId === jobId
      : useAppStore.getState().brollComposeJobId === jobId;

  let retryDelayMs = 1200;
  try {
    let first = immediateFirstCheck;
    while (shouldContinue()) {
      if (!first) {
        await sleep(retryDelayMs);
      }
      first = false;
      if (!shouldContinue()) break;

      const onlineReady = await waitForOnlineOrAbort(shouldContinue);
      if (!onlineReady || !shouldContinue()) break;

      try {
        const latest = await getBrollJobStatus(jobId);
        retryDelayMs = 1200;
        if (!shouldContinue()) break;
        useAppStore.getState().setNetworkState({ connectionPaused: false });

        const hasError = latest.status === "failed" || Boolean(latest.error);
        if (hasError && latest.error) {
          logDiagnosticError(mode === "transcription" ? "brollTranscriptionJob" : "brollComposeJob", latest.error, { jobId });
        }

        if (mode === "transcription") {
          useAppStore.getState().setBrollTranscriptionState({
            brollTranscriptionStatus: latest.status,
            brollTranscriptionProgress: latest.progress,
            brollTranscriptionMessage: hasError ? GENERIC_ERROR_MESSAGE : latest.message,
            brollTranscriptionError: hasError ? GENERIC_ERROR_MESSAGE : null,
            transcript: latest.segments ?? useAppStore.getState().transcript,
          });
          if (latest.status === "completed" || latest.status === "failed") {
            break;
          }
        } else {
          useAppStore.getState().setBrollComposeState({
            brollComposeStatus: latest.status,
            brollComposeStage: latest.stage ?? null,
            brollComposeProgress: latest.progress,
            brollComposeMessage: hasError ? GENERIC_ERROR_MESSAGE : latest.message,
            brollComposeError: hasError ? GENERIC_ERROR_MESSAGE : null,
            brollComposeUploadRetryable: Boolean(latest.upload_retryable),
          });
          if (latest.status === "completed" && latest.output_video_id) {
            if (latest.output_persisted === false || latest.preview_available === false) {
              const msg = latest.delivery_error || "Rendered video is unavailable in cloud storage.";
              logDiagnosticError("brollComposeDelivery", msg, {
                jobId,
                outputVideoId: latest.output_video_id,
              });
              useAppStore.getState().setBrollComposeState({
                brollComposeError: GENERIC_ERROR_MESSAGE,
              });
              break;
            }
            const detail = await getVideoDetail(latest.output_video_id);
            useAppStore.getState().setBrollOutputVideo({
              videoId: detail.video_id,
              objectKey: detail.filename,
              filename: detail.filename,
              downloadFilename: detail.download_filename,
              sizeBytes: detail.size_bytes,
              contentType: detail.content_type,
              previewUrl: detail.preview_url,
              metadata: detail.metadata,
              isProcessed: true,
              sourceVideoId: detail.source_video_id,
              effectApplied: detail.effect_applied,
            });
            onCompletedNavigate?.();
            break;
          }
          if (latest.status === "failed") {
            break;
          }
        }
      } catch (err) {
        if (!shouldContinue()) break;
        if (isTransientConnectionError(err)) {
          useAppStore.getState().setNetworkState({ connectionPaused: true });
          retryDelayMs = Math.min(5000, retryDelayMs === 1200 ? 2500 : retryDelayMs + 1000);
          continue;
        }
        useAppStore.getState().setNetworkState({ connectionPaused: false });
        if (mode === "transcription") {
          useAppStore.getState().setBrollTranscriptionState({
            brollTranscriptionStatus: "failed",
            brollTranscriptionError: toUserErrorMessage(err, "transcription"),
          });
        } else {
          useAppStore.getState().setBrollComposeState({
            brollComposeStatus: "failed",
            brollComposeStage: "failed",
            brollComposeError: toUserErrorMessage(err, "composeBroll"),
          });
        }
        break;
      }
    }
  } finally {
    activePollKeys.delete(key);
  }
}

export async function recoverWorkspaceJobsAndUrls(onBrollComplete?: () => void): Promise<void> {
  const state = useAppStore.getState();
  if (!state.isOnline || state.videoDeleting) return;

  // Recover active or unhydrated video processing job
  if (
    state.processingJobId &&
    (state.processingStatus === "queued" ||
      state.processingStatus === "processing" ||
      state.connectionPaused ||
      (state.processingStatus === "completed" && !state.processedVideo))
  ) {
    void runResilientProcessingPoll(state.processingJobId, true);
  } else if (state.sourceVideo && state.processingStatus === "queued" && !state.processingJobId) {
    try {
      const latest = await getLatestProcessingJobForVideo(state.sourceVideo.videoId);
      if (latest) {
        await applyProcessingStatusUpdate(latest.job_id, latest);
        if (latest.status === "queued" || latest.status === "processing") {
          void runResilientProcessingPoll(latest.job_id, false);
        }
      }
    } catch {
      // Non-fatal recovery probe
    }
  }

  // Recover active transcription or B-roll composition jobs
  if (
    state.brollTranscriptionJobId &&
    (state.brollTranscriptionStatus === "queued" ||
      state.brollTranscriptionStatus === "processing" ||
      state.connectionPaused)
  ) {
    void runResilientBrollPoll(state.brollTranscriptionJobId, "transcription", undefined, true);
  }
  if (
    state.brollComposeJobId &&
    (state.brollComposeStatus === "queued" ||
      state.brollComposeStatus === "processing" ||
      state.connectionPaused ||
      (state.brollComposeStatus === "completed" && !state.brollOutputVideo))
  ) {
    void runResilientBrollPoll(state.brollComposeJobId, "compose", onBrollComplete, true);
  }

  // Silently refresh short-lived preview URLs on reconnect or tab reload when videos exist
  const refreshIfPresent = async (
    key: "sourceVideo" | "processedVideo" | "brollTargetVideo" | "brollOutputVideo"
  ) => {
    const asset = useAppStore.getState()[key];
    if (!asset?.videoId) return;
    try {
      const detail = await getVideoDetail(asset.videoId);
      useAppStore.setState((s) => {
        const cur = s[key];
        if (!cur || cur.videoId !== asset.videoId) return {};
        return {
          [key]: {
            ...cur,
            previewUrl: detail.preview_url,
            metadata: detail.metadata ?? cur.metadata,
            downloadFilename: detail.download_filename || cur.downloadFilename,
            sizeBytes: detail.size_bytes || cur.sizeBytes,
          },
        };
      });
    } catch {
      // Non-fatal: individual VideoPlayer instances also provide bounded /stream fallback & Refresh
    }
  };

  await Promise.allSettled([
    refreshIfPresent("sourceVideo"),
    refreshIfPresent("processedVideo"),
    refreshIfPresent("brollTargetVideo"),
    refreshIfPresent("brollOutputVideo"),
  ]);
}

export function useEditorWorkflow(): EditorActionHandlers {
  const mountedRef = useRef(true);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const uploadInFlightRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      uploadAbortRef.current?.abort();
    };
  }, []);

  const onCancelVideoUpload = useCallback(() => {
    uploadAbortRef.current?.abort();
  }, []);

  const onUploadVideo = useCallback(async (file: File) => {
    if (uploadInFlightRef.current) {
      return;
    }
    uploadInFlightRef.current = true;
    const controller = new AbortController();
    uploadAbortRef.current = controller;

    const store = useAppStore.getState();
    const activeLimits = store.limitsConfig ?? store.backendHealth?.limits;
    store.setUploadProgress(0, "Preparing upload...");
    try {
      const completed = await uploadAssetToB2(file, "video", {
        signal: controller.signal,
        multipartThresholdBytes: activeLimits?.multipart_threshold_bytes,
        partSizeBytes: activeLimits?.multipart_part_size_bytes,
        onStateChange: (state) => {
          if (mountedRef.current) {
            useAppStore.getState().setUploadProgress(state.progress, state.message);
          }
        },
      });
      useAppStore.getState().setSourceVideo({
        videoId: completed.video_id,
        objectKey: completed.object_key,
        filename: completed.filename,
        sizeBytes: completed.size_bytes,
        contentType: completed.content_type,
        previewUrl: completed.preview_url,
        metadata: completed.metadata,
        isProcessed: false,
      });
    } catch (err) {
      if (err instanceof UploadCancelledError) {
        return;
      }
      throw err;
    } finally {
      uploadInFlightRef.current = false;
      if (uploadAbortRef.current === controller) {
        uploadAbortRef.current = null;
      }
      if (mountedRef.current) {
        useAppStore.getState().setUploadProgress(null, null);
      }
    }
  }, []);

  const onUploadBgImage = useCallback(async (file: File) => {
    const completed = await uploadAssetToB2(file, "background_image");
    const previewLocalUrl = URL.createObjectURL(file);
    useAppStore.getState().setBackgroundImage({
      videoId: completed.video_id,
      objectKey: completed.object_key,
      filename: completed.filename,
      sizeBytes: completed.size_bytes,
      previewLocalUrl,
    });
  }, []);

  const pollProcessingJob = useCallback(async (jobId: string) => {
    await runResilientProcessingPoll(jobId, false);
  }, []);

  const onProcessVideo = useCallback(async () => {
    const {
      sourceVideo,
      effect,
      blurLevel,
      backgroundImage,
      uploadProgress,
      processingJobId,
      processingStatus,
      videoDeleting,
    } = useAppStore.getState();

    if (!sourceVideo || uploadProgress !== null || videoDeleting) {
      return;
    }
    if (processingStatus === "queued" || processingStatus === "processing") {
      if (processingJobId) {
        await pollProcessingJob(processingJobId);
      }
      return;
    }
    if (processingStatus === "completed") {
      return;
    }

    const setProcessing = useAppStore.getState().setProcessingState;
    setProcessing({
      processingStatus: "queued",
      processingStage: "queued",
      processingProgress: 0,
      processingMessage: "Starting processing job...",
      processingError: null,
      processingUploadRetryable: false,
      processingInterrupted: false,
      processingCanRetryFromSource: false,
      settingsChangedSinceProcess: false,
    });

    try {
      const job = await startVideoProcessing({
        video_id: sourceVideo.videoId,
        effect,
        blur_level: blurLevel,
        background_image_key:
          effect === "replace" ? backgroundImage?.objectKey ?? null : null,
      });

      setProcessing({
        processingJobId: job.job_id,
        processingStatus: job.status,
        processingStage: job.stage ?? "queued",
        processingProgress: job.progress,
        processingMessage: job.message,
        processingUploadRetryable: Boolean(job.upload_retryable),
      });

      await pollProcessingJob(job.job_id);
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 409) {
        try {
          const existing = await getLatestProcessingJobForVideo(sourceVideo.videoId);
          if (existing) {
            await applyProcessingStatusUpdate(existing.job_id, existing);
            if (existing.status === "queued" || existing.status === "processing") {
              await pollProcessingJob(existing.job_id);
            }
            return;
          }
        } catch {
          // Fall through to standard error state
        }
      }
      const latestState = useAppStore.getState();
      if (isTransientConnectionError(err) && latestState.sourceVideo?.videoId === sourceVideo.videoId) {
        useAppStore.getState().setNetworkState({ connectionPaused: true });
        return;
      }
      setProcessing({
        processingStatus: "failed",
        processingStage: "failed",
        processingMessage: GENERIC_ERROR_MESSAGE,
        processingError: toUserErrorMessage(err, "processVideo"),
        processingUploadRetryable: false,
      });
    }
  }, [pollProcessingJob]);

  const onRetryProcessingFromSource = useCallback(async () => {
    const {
      processingJobId,
      sourceVideo,
      effect,
      blurLevel,
      backgroundImage,
      processingStatus,
      videoDeleting,
      setProcessingState,
    } = useAppStore.getState();

    if (!sourceVideo || videoDeleting) return;
    if (processingStatus === "queued" || processingStatus === "processing") return;

    setProcessingState({
      processingStatus: "queued",
      processingStage: "queued",
      processingProgress: 0,
      processingMessage: "Restarting processing from the original uploaded video...",
      processingError: null,
      processingUploadRetryable: false,
      processingInterrupted: false,
      processingCanRetryFromSource: false,
    });

    try {
      const job = processingJobId
        ? await retryProcessingFromSource(processingJobId)
        : await startVideoProcessing({
            video_id: sourceVideo.videoId,
            effect,
            blur_level: blurLevel,
            background_image_key:
              effect === "replace" ? backgroundImage?.objectKey ?? null : null,
          });

      setProcessingState({
        processingJobId: job.job_id,
        processingStatus: job.status,
        processingStage: job.stage ?? "queued",
        processingProgress: job.progress,
        processingMessage: job.message,
        processingUploadRetryable: Boolean(job.upload_retryable),
      });

      await pollProcessingJob(job.job_id);
    } catch (err) {
      setProcessingState({
        processingStatus: "failed",
        processingStage: "failed",
        processingMessage: GENERIC_ERROR_MESSAGE,
        processingError: toUserErrorMessage(err, "retryProcessingFromSource"),
        processingCanRetryFromSource: true,
      });
    }
  }, [pollProcessingJob]);

  const onRetryProcessUpload = useCallback(async () => {
    const { processingJobId, processingStatus, processingUploadRetryable, videoDeleting } =
      useAppStore.getState();
    if (
      !processingJobId ||
      !processingUploadRetryable ||
      videoDeleting ||
      processingStatus === "queued" ||
      processingStatus === "processing"
    ) {
      return;
    }

    const setProcessing = useAppStore.getState().setProcessingState;
    setProcessing({
      processingStatus: "queued",
      processingStage: "uploading",
      processingProgress: 92,
      processingMessage: "Retrying cloud storage upload...",
      processingError: null,
      processingUploadRetryable: false,
    });

    try {
      const job = await retryProcessingUpload(processingJobId);
      setProcessing({
        processingJobId: job.job_id,
        processingStatus: job.status,
        processingStage: job.stage ?? "uploading",
        processingProgress: job.progress,
        processingMessage: job.message,
        processingUploadRetryable: Boolean(job.upload_retryable),
      });
      await pollProcessingJob(job.job_id);
    } catch (err) {
      if (mountedRef.current) {
        setProcessing({
          processingStatus: "failed",
          processingStage: "failed",
          processingMessage: GENERIC_ERROR_MESSAGE,
          processingError: toUserErrorMessage(err, "retryProcessUpload"),
        });
      }
    }
  }, [pollProcessingJob]);

  const onDownloadProcessed = useCallback(async () => {
    const { processedVideo } = useAppStore.getState();
    if (!processedVideo) return;
    const dl = await getVideoDownloadUrl(processedVideo.videoId);
    await downloadVideoAsset(dl);
  }, []);

  const onRefreshVideoUrls = useCallback(async () => {
    const { sourceVideo, processedVideo } = useAppStore.getState();
    if (sourceVideo) {
      const detail = await getVideoDetail(sourceVideo.videoId);
      useAppStore.setState((s) => ({
        sourceVideo: s.sourceVideo
          ? { ...s.sourceVideo, previewUrl: detail.preview_url, metadata: detail.metadata }
          : null,
      }));
    }
    if (processedVideo) {
      const detail = await getVideoDetail(processedVideo.videoId);
      useAppStore.setState((s) => ({
        processedVideo: s.processedVideo
          ? { ...s.processedVideo, previewUrl: detail.preview_url, metadata: detail.metadata }
          : null,
      }));
    }
  }, []);

  return {
    onUploadVideo,
    onCancelVideoUpload,
    onUploadBgImage,
    onProcessVideo,
    onRetryProcessingFromSource,
    onRetryProcessUpload,
    onDownloadProcessed,
    onRefreshVideoUrls,
  };
}

export function useBrollWorkflow(): BrollActionHandlers {
  const navigate = useNavigate();
  const mountedRef = useRef(true);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const uploadInFlightRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      uploadAbortRef.current?.abort();
    };
  }, []);

  const getActiveVideo = () => {
    const { brollTargetVideo, processedVideo } = useAppStore.getState();
    return brollTargetVideo ?? processedVideo;
  };

  const getTotalDuration = () => {
    const video = getActiveVideo();
    const { transcript } = useAppStore.getState();
    if (video?.metadata?.duration && video.metadata.duration > 0) {
      return video.metadata.duration;
    }
    if (transcript && transcript.length > 0) {
      return Math.max(...transcript.map((s) => s.end));
    }
    return 0;
  };

  const onCancelBrollUpload = useCallback(() => {
    uploadAbortRef.current?.abort();
  }, []);

  const onUploadBrollVideo = useCallback(
    async (file: File, onProgress?: (pct: number, message?: string) => void) => {
      if (uploadInFlightRef.current) {
        return;
      }
      uploadInFlightRef.current = true;
      const controller = new AbortController();
      uploadAbortRef.current = controller;
      const store = useAppStore.getState();
      const activeLimits = store.limitsConfig ?? store.backendHealth?.limits;
      try {
        const completed = await uploadAssetToB2(file, "video", {
          signal: controller.signal,
          multipartThresholdBytes: activeLimits?.multipart_threshold_bytes,
          partSizeBytes: activeLimits?.multipart_part_size_bytes,
          onStateChange: (state) => {
            if (mountedRef.current) {
              onProgress?.(state.progress, state.message);
            }
          },
        });
        useAppStore.getState().setBrollTargetVideo({
          videoId: completed.video_id,
          objectKey: completed.object_key,
          filename: completed.filename,
          sizeBytes: completed.size_bytes,
          contentType: completed.content_type,
          previewUrl: completed.preview_url,
          metadata: completed.metadata,
          isProcessed: false,
        });
      } catch (err) {
        if (err instanceof UploadCancelledError) {
          return;
        }
        throw err;
      } finally {
        uploadInFlightRef.current = false;
        if (uploadAbortRef.current === controller) {
          uploadAbortRef.current = null;
        }
      }
    },
    []
  );

  const onTranscribe = useCallback(async () => {
    const activeVideo = getActiveVideo();
    const { setBrollTranscriptionState: setTr, videoDeleting } = useAppStore.getState();
    if (videoDeleting) return;
    if (!activeVideo) {
      setTr({
        brollTranscriptionError:
          "Please select or upload a video before creating a transcript.",
      });
      return;
    }

    setTr({
      brollTranscriptionStatus: "queued",
      brollTranscriptionProgress: 0,
      brollTranscriptionMessage: "Starting transcription...",
      brollTranscriptionError: null,
    });

    try {
      const job = await startTranscriptionJob(activeVideo.videoId);
      setTr({
        brollTranscriptionJobId: job.job_id,
        brollTranscriptionStatus: job.status,
        brollTranscriptionProgress: job.progress,
        brollTranscriptionMessage: job.message,
      });

      await runResilientBrollPoll(job.job_id, "transcription", undefined, false);
    } catch (err) {
      if (mountedRef.current) {
        setTr({
          brollTranscriptionStatus: "failed",
          brollTranscriptionError: toUserErrorMessage(err, "transcription"),
        });
      }
    }
  }, []);

  const onGenerateKeywords = useCallback(async () => {
    const { transcript, setKeywordsState } = useAppStore.getState();
    if (!transcript || transcript.length === 0) {
      setKeywordsState(
        null,
        "Please generate a video transcript before generating keywords."
      );
      return;
    }
    try {
      const kws = await generateKeywords(transcript);
      setKeywordsState(kws, null);
    } catch (err) {
      setKeywordsState(null, toUserErrorMessage(err, "generateKeywords"));
    }
  }, []);

  const onSearchSuggested = useCallback(async () => {
    const { keywords, transcript, mediaFilter, setSuggestedState } = useAppStore.getState();
    if (!keywords || keywords.length === 0) {
      setSuggestedState(
        null,
        "Please generate AI keywords in Step 2 before searching for stock footage."
      );
      return;
    }
    try {
      const clips = await searchSuggestedStock({
        keywords,
        transcript,
        video_duration: getTotalDuration(),
        media_type: mediaFilter,
      });
      setSuggestedState(clips, null);
    } catch (err) {
      setSuggestedState(null, toUserErrorMessage(err, "searchSuggested"));
    }
  }, []);

  const onSearchManual = useCallback(async (query: string, page = 1) => {
    const cleaned = query.trim();
    const { transcript, mediaFilter, manualClips, setManualState } = useAppStore.getState();
    if (!cleaned) {
      setManualState("", null, "Please enter search keywords before searching for stock footage.", 1);
      return;
    }
    try {
      const clips = await searchManualStock({
        query: cleaned,
        transcript,
        video_duration: getTotalDuration(),
        page,
        media_type: mediaFilter,
      });
      if (page > 1 && manualClips && manualClips.length > 0) {
        const seen = new Set(
          manualClips.map((c) => `${c.media_type || "video"}:${String(c.id)}`)
        );
        const merged = [
          ...manualClips,
          ...clips.filter((c) => !seen.has(`${c.media_type || "video"}:${String(c.id)}`)),
        ];
        setManualState(cleaned, merged, null, page);
      } else {
        setManualState(cleaned, clips, null, page);
      }
    } catch (err) {
      setManualState(
        cleaned,
        page > 1 ? manualClips : null,
        toUserErrorMessage(err, "searchManual"),
        page
      );
    }
  }, []);

  const onSyncPlacements = useCallback(async () => {
    const { selectedClips, transcript, placements, setPlacements } =
      useAppStore.getState();
    if (selectedClips.length === 0) {
      setPlacements([]);
      return;
    }
    const existingById = new Map(placements.map((p) => [String(p.clip.id), p]));
    try {
      const computed = await calculatePlacements({
        clips: selectedClips,
        transcript,
        video_duration: getTotalDuration(),
      });
      const merged = computed.map((item) => {
        const prev = existingById.get(String(item.clip.id));
        if (prev && prev.start < prev.end) {
          return { ...item, start: prev.start, end: prev.end, duration: prev.duration };
        }
        return item;
      });
      setPlacements(merged);
    } catch {
      // Fallback default interval if backend placement preview fails temporarily
      const fallback = selectedClips.map((c, idx) => {
        const prev = existingById.get(String(c.id));
        if (prev) return prev;
        const start = idx * 3;
        const end = start + 3;
        return {
          clip: c,
          start,
          end,
          duration: 3,
          segment_index: idx,
          text: c.suggested_placement?.text || "Custom timeline placement",
        };
      });
      setPlacements(fallback);
    }
  }, []);

  const pollBrollComposeJob = useCallback(
    async (jobId: string) => {
      await runResilientBrollPoll(jobId, "compose", () => navigate("/preview"), false);
    },
    [navigate]
  );

  const onComposeBroll = useCallback(async () => {
    const activeVideo = getActiveVideo();
    const { placements, brollComposeStatus, videoDeleting, setBrollComposeState } =
      useAppStore.getState();

    if (!activeVideo || placements.length === 0 || videoDeleting) return;
    if (brollComposeStatus === "queued" || brollComposeStatus === "processing") return;

    const invalid = placements.some((p) => p.start >= p.end);
    if (invalid) {
      setBrollComposeState({
        brollComposeError: "Start timestamp must be strictly before End timestamp.",
      });
      return;
    }

    setBrollComposeState({
      brollComposeStatus: "queued",
      brollComposeStage: "queued",
      brollComposeProgress: 0,
      brollComposeMessage: "Starting B-roll video composition...",
      brollComposeError: null,
      brollComposeUploadRetryable: false,
    });

    try {
      const job = await startBrollCompose({
        video_id: activeVideo.videoId,
        placements: placements.map((p) => ({
          clip: p.clip,
          start: p.start,
          end: p.end,
        })),
      });

      setBrollComposeState({
        brollComposeJobId: job.job_id,
        brollComposeStatus: job.status,
        brollComposeStage: job.stage ?? "queued",
        brollComposeProgress: job.progress,
        brollComposeMessage: job.message,
        brollComposeUploadRetryable: Boolean(job.upload_retryable),
      });

      await pollBrollComposeJob(job.job_id);
    } catch (err) {
      if (mountedRef.current) {
        setBrollComposeState({
          brollComposeStatus: "failed",
          brollComposeStage: "failed",
          brollComposeError: toUserErrorMessage(err, "composeBroll"),
          brollComposeUploadRetryable: false,
        });
      }
    }
  }, [pollBrollComposeJob]);

  const onComposeMixedMedia = useCallback(async () => {
    const activeVideo = getActiveVideo();
    const {
      timelineSegments,
      introConfig,
      outroConfig,
      brollComposeStatus,
      videoDeleting,
      setBrollComposeState,
      setTimelineSegments,
    } = useAppStore.getState();

    if (!activeVideo || videoDeleting) return;
    if (brollComposeStatus === "queued" || brollComposeStatus === "processing") return;

    if (introConfig.enabled && !introConfig.title.trim()) {
      setBrollComposeState({
        brollComposeError: "Please enter a title for the Introductory Card or disable it.",
      });
      return;
    }
    if (outroConfig.enabled && !outroConfig.title.trim()) {
      setBrollComposeState({
        brollComposeError: "Please enter text for the Thank-You Card or disable it.",
      });
      return;
    }

    const segmentsToUse =
      timelineSegments.length > 0
        ? timelineSegments
        : [
            {
              segment_id: `orig_full_${activeVideo.videoId}`,
              segment_type: "original_video" as const,
              order: 0,
              source_asset_id: activeVideo.videoId,
              source_url: activeVideo.previewUrl,
              title: activeVideo.filename,
              start_time: 0,
              duration: Math.max(0.5, Number((activeVideo.metadata?.duration ?? 5).toFixed(2))),
              fit_mode: "contain" as const,
              transition: "none" as const,
            },
          ];

    setBrollComposeState({
      brollComposeStatus: "queued",
      brollComposeStage: "queued",
      brollComposeProgress: 0,
      brollComposeMessage: "Validating mixed-media timeline...",
      brollComposeError: null,
      brollComposeUploadRetryable: false,
    });

    try {
      const payload = {
        video_id: activeVideo.videoId,
        segments: segmentsToUse,
        intro: introConfig,
        outro: outroConfig,
        preserve_original_audio: true,
      };
      const normalized = await validateMixedMediaTimeline(payload);
      if (timelineSegments.length > 0) {
        const bodyOnly = normalized.segments.filter(
          (s) => s.segment_type !== "intro_card" && s.segment_type !== "thank_you_card"
        );
        setTimelineSegments(bodyOnly);
      }

      const job = await startMixedMediaProcess(payload);
      setBrollComposeState({
        brollComposeJobId: job.job_id,
        brollComposeStatus: job.status,
        brollComposeStage: job.stage ?? "queued",
        brollComposeProgress: job.progress,
        brollComposeMessage: job.message,
        brollComposeUploadRetryable: Boolean(job.upload_retryable),
      });

      await pollBrollComposeJob(job.job_id);
    } catch (err) {
      if (mountedRef.current) {
        setBrollComposeState({
          brollComposeStatus: "failed",
          brollComposeStage: "failed",
          brollComposeError: toUserErrorMessage(err, "composeMixedMedia"),
          brollComposeUploadRetryable: false,
        });
      }
    }
  }, [pollBrollComposeJob]);

  const onRetryBrollUpload = useCallback(async () => {
    const {
      brollComposeJobId,
      brollComposeStatus,
      brollComposeUploadRetryable,
      setBrollComposeState,
    } = useAppStore.getState();
    if (
      !brollComposeJobId ||
      !brollComposeUploadRetryable ||
      brollComposeStatus === "queued" ||
      brollComposeStatus === "processing"
    ) {
      return;
    }

    setBrollComposeState({
      brollComposeStatus: "queued",
      brollComposeStage: "uploading",
      brollComposeProgress: 92,
      brollComposeMessage: "Retrying B-roll cloud storage upload...",
      brollComposeError: null,
      brollComposeUploadRetryable: false,
    });

    try {
      const job = await retryBrollUpload(brollComposeJobId);
      setBrollComposeState({
        brollComposeJobId: job.job_id,
        brollComposeStatus: job.status,
        brollComposeStage: job.stage ?? "uploading",
        brollComposeProgress: job.progress,
        brollComposeMessage: job.message,
        brollComposeUploadRetryable: Boolean(job.upload_retryable),
      });
      await pollBrollComposeJob(job.job_id);
    } catch (err) {
      if (mountedRef.current) {
        setBrollComposeState({
          brollComposeStatus: "failed",
          brollComposeStage: "failed",
          brollComposeError: toUserErrorMessage(err, "retryBrollUpload"),
        });
      }
    }
  }, [pollBrollComposeJob]);

  const onRefreshBrollVideoUrl = useCallback(async () => {
    const activeVideo = getActiveVideo();
    if (!activeVideo) return;
    const detail = await getVideoDetail(activeVideo.videoId);
    useAppStore.setState((s) => ({
      brollTargetVideo:
        s.brollTargetVideo?.videoId === activeVideo.videoId
          ? { ...s.brollTargetVideo, previewUrl: detail.preview_url }
          : s.brollTargetVideo,
      processedVideo:
        s.processedVideo?.videoId === activeVideo.videoId
          ? { ...s.processedVideo, previewUrl: detail.preview_url }
          : s.processedVideo,
    }));
  }, []);

  return {
    onUploadBrollVideo,
    onCancelBrollUpload,
    onTranscribe,
    onGenerateKeywords,
    onSearchSuggested,
    onSearchManual,
    onSyncPlacements,
    onComposeBroll,
    onComposeMixedMedia,
    onRetryBrollUpload,
    onRefreshBrollVideoUrl,
  };
}

export function usePreviewWorkflow(): PreviewActionHandlers {
  const onDownloadVideo = useCallback(async (videoId: string) => {
    const dl = await getVideoDownloadUrl(videoId);
    await downloadVideoAsset(dl);
  }, []);

  const onRefreshPreviewUrls = useCallback(async () => {
    const { sourceVideo, processedVideo, brollOutputVideo } = useAppStore.getState();
    if (sourceVideo) {
      const detail = await getVideoDetail(sourceVideo.videoId);
      useAppStore.setState((s) => ({
        sourceVideo: s.sourceVideo ? { ...s.sourceVideo, previewUrl: detail.preview_url } : null,
      }));
    }
    if (processedVideo) {
      const detail = await getVideoDetail(processedVideo.videoId);
      useAppStore.setState((s) => ({
        processedVideo: s.processedVideo
          ? { ...s.processedVideo, previewUrl: detail.preview_url }
          : null,
      }));
    }
    if (brollOutputVideo) {
      const detail = await getVideoDetail(brollOutputVideo.videoId);
      useAppStore.setState((s) => ({
        brollOutputVideo: s.brollOutputVideo
          ? { ...s.brollOutputVideo, previewUrl: detail.preview_url }
          : null,
      }));
    }
  }, []);

  return {
    onDownloadVideo,
    onRefreshPreviewUrls,
  };
}

export function useClearVideoWorkspace() {
  const clearInFlightRef = useRef(false);

  const clearVideoWorkspace = useCallback(async () => {
    const state = useAppStore.getState();
    if (clearInFlightRef.current || state.videoDeleting) return;
    const hasActiveJob =
      state.uploadProgress !== null ||
      state.processingStatus === "queued" ||
      state.processingStatus === "processing" ||
      state.brollTranscriptionStatus === "queued" ||
      state.brollTranscriptionStatus === "processing" ||
      state.brollComposeStatus === "queued" ||
      state.brollComposeStatus === "processing";

    if (hasActiveJob) {
      const msg = "Wait for or cancel the active upload or processing job before clearing this video.";
      state.setVideoDeletingState({ videoDeleteError: msg });
      throw new Error(msg);
    }

    const targetVideoId =
      state.sourceVideo?.videoId ??
      state.processedVideo?.sourceVideoId ??
      state.processedVideo?.videoId ??
      state.brollTargetVideo?.sourceVideoId ??
      state.brollTargetVideo?.videoId ??
      state.brollOutputVideo?.sourceVideoId ??
      state.brollOutputVideo?.videoId ??
      null;

    clearInFlightRef.current = true;
    state.setVideoDeletingState({
      videoDeleting: true,
      videoDeleteError: null,
      workspaceNotice: null,
    });

    try {
      if (targetVideoId) {
        await deleteStoredVideo(targetVideoId, state.backgroundImage?.videoId ?? null);
      }
      const next = useAppStore.getState();
      next.resetVideoWorkspace();
      next.setVideoDeletingState({
        videoDeleting: false,
        videoDeleteError: null,
        workspaceNotice: "Video and associated files deleted successfully.",
      });
    } catch (err) {
      const message = toUserErrorMessage(err, "deleteVideo");
      useAppStore.getState().setVideoDeletingState({
        videoDeleting: false,
        videoDeleteError: message,
      });
      throw new Error(message);
    } finally {
      clearInFlightRef.current = false;
    }
  }, []);

  return { clearVideoWorkspace };
}

export function useResetEntireWorkspace() {
  const resetInFlightRef = useRef(false);

  const resetEntireWorkspace = useCallback(async () => {
    const state = useAppStore.getState();
    if (resetInFlightRef.current || state.workspaceResetting) return;

    resetInFlightRef.current = true;
    state.setWorkspaceResetState({
      workspaceResetting: true,
      workspaceResetError: null,
      workspaceNotice: null,
    });

    try {
      const result = await resetCloudWorkspace();
      if (!result.reset) {
        const msg = "Workspace reset did not finish cleaning cloud storage. Please retry.";
        useAppStore.getState().setWorkspaceResetState({
          workspaceResetting: false,
          workspaceResetError: msg,
        });
        throw new Error(msg);
      }

      // Clear active polling keys & reset all local workspace caches ONLY after full backend success
      activePollKeys.clear();
      const next = useAppStore.getState();
      next.resetAll();
      if (typeof window !== "undefined" && window.localStorage) {
        try {
          for (const key of Object.keys(window.localStorage)) {
            if (key.startsWith("aideo")) {
              window.localStorage.removeItem(key);
            }
          }
        } catch {
          // Ignore storage restrictions
        }
      }
      next.setWorkspaceResetState({
        workspaceResetting: false,
        workspaceResetError: null,
        workspaceNotice:
          "Workspace reset completed. All stored videos, processing jobs, and cloud files have been cleared.",
      });
    } catch (err) {
      const message = toUserErrorMessage(err, "resetWorkspace");
      useAppStore.getState().setWorkspaceResetState({
        workspaceResetting: false,
        workspaceResetError:
          err instanceof Error && err.message.includes("incomplete")
            ? err.message
            : "Workspace reset failed or was incomplete. Existing cloud items may still remain — please try again.",
      });
      throw new Error(message);
    } finally {
      resetInFlightRef.current = false;
    }
  }, []);

  return { resetEntireWorkspace };
}
