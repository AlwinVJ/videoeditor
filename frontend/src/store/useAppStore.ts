import { create } from "zustand";
import type {
  BlurLevel,
  CalculatedPlacement,
  EffectType,
  HealthResponse,
  JobStatus,
  LimitsConfigResponse,
  StockClip,
  TranscriptSegment,
  VideoMetadata,
} from "@/types/api";

export interface VideoAsset {
  videoId: string;
  objectKey: string;
  filename: string;
  downloadFilename?: string;
  sizeBytes: number;
  contentType: string;
  previewUrl: string | null;
  metadata: VideoMetadata | null;
  isProcessed: boolean;
  effectApplied?: string | null;
}

export interface BackgroundImageAsset {
  videoId: string;
  objectKey: string;
  filename: string;
  sizeBytes: number;
  previewLocalUrl?: string;
}

interface AppStoreState {
  // Backend connectivity & authoritative limits
  backendHealth: HealthResponse | null;
  backendHealthError: string | null;
  backendHealthErrorTitle: string | null;
  limitsConfig: LimitsConfigResponse | null;
  setBackendHealth: (
    health: HealthResponse | null,
    error?: string | null,
    errorTitle?: string | null
  ) => void;
  setLimitsConfig: (limits: LimitsConfigResponse | null) => void;

  // Editor state
  sourceVideo: VideoAsset | null;
  processedVideo: VideoAsset | null;
  backgroundImage: BackgroundImageAsset | null;
  effect: EffectType;
  blurLevel: BlurLevel;
  previewMode: "comparison" | "processed_only";
  uploadProgress: number | null;
  uploadStatusMessage: string | null;
  processingJobId: string | null;
  processingStatus: JobStatus | "idle";
  processingStage: string | null;
  processingProgress: number;
  processingMessage: string;
  processingError: string | null;
  processingUploadRetryable: boolean;

  // B-roll state
  brollTargetVideo: VideoAsset | null;
  brollOutputVideo: VideoAsset | null;
  brollTranscriptionJobId: string | null;
  brollTranscriptionStatus: JobStatus | "idle";
  brollTranscriptionProgress: number;
  brollTranscriptionMessage: string;
  brollTranscriptionError: string | null;
  transcript: TranscriptSegment[] | null;
  keywords: string[] | null;
  keywordsError: string | null;
  suggestedClips: StockClip[] | null;
  suggestedError: string | null;
  manualQuery: string;
  manualClips: StockClip[] | null;
  manualError: string | null;
  selectedClips: StockClip[];
  placements: CalculatedPlacement[];
  brollComposeJobId: string | null;
  brollComposeStatus: JobStatus | "idle";
  brollComposeStage: string | null;
  brollComposeProgress: number;
  brollComposeMessage: string;
  brollComposeError: string | null;
  brollComposeUploadRetryable: boolean;

  // Actions
  setSourceVideo: (video: VideoAsset | null) => void;
  setProcessedVideo: (video: VideoAsset | null) => void;
  setBackgroundImage: (bg: BackgroundImageAsset | null) => void;
  setEffect: (effect: EffectType) => void;
  setBlurLevel: (level: BlurLevel) => void;
  setPreviewMode: (mode: "comparison" | "processed_only") => void;
  setUploadProgress: (pct: number | null, statusMessage?: string | null) => void;
  setProcessingState: (patch: Partial<{
    processingJobId: string | null;
    processingStatus: JobStatus | "idle";
    processingStage: string | null;
    processingProgress: number;
    processingMessage: string;
    processingError: string | null;
    processingUploadRetryable: boolean;
  }>) => void;

  transferProcessedToBroll: () => void;
  setBrollTargetVideo: (video: VideoAsset | null) => void;
  setBrollOutputVideo: (video: VideoAsset | null) => void;
  setBrollTranscriptionState: (patch: Partial<{
    brollTranscriptionJobId: string | null;
    brollTranscriptionStatus: JobStatus | "idle";
    brollTranscriptionProgress: number;
    brollTranscriptionMessage: string;
    brollTranscriptionError: string | null;
    transcript: TranscriptSegment[] | null;
  }>) => void;
  setKeywordsState: (keywords: string[] | null, error?: string | null) => void;
  setSuggestedState: (clips: StockClip[] | null, error?: string | null) => void;
  setManualState: (query: string, clips: StockClip[] | null, error?: string | null) => void;
  toggleClipSelection: (clip: StockClip) => void;
  removeSelectedClip: (clipId: number | string) => void;
  setPlacements: (placements: CalculatedPlacement[]) => void;
  updatePlacementTime: (clipId: number | string, start: number, end: number) => void;
  setBrollComposeState: (patch: Partial<{
    brollComposeJobId: string | null;
    brollComposeStatus: JobStatus | "idle";
    brollComposeStage: string | null;
    brollComposeProgress: number;
    brollComposeMessage: string;
    brollComposeError: string | null;
    brollComposeUploadRetryable: boolean;
  }>) => void;
  resetAll: () => void;
}

const initialBrollData = {
  brollTranscriptionJobId: null,
  brollTranscriptionStatus: "idle" as const,
  brollTranscriptionProgress: 0,
  brollTranscriptionMessage: "",
  brollTranscriptionError: null,
  transcript: null,
  keywords: null,
  keywordsError: null,
  suggestedClips: null,
  suggestedError: null,
  manualQuery: "",
  manualClips: null,
  manualError: null,
  selectedClips: [],
  placements: [],
  brollComposeJobId: null,
  brollComposeStatus: "idle" as const,
  brollComposeStage: null as string | null,
  brollComposeProgress: 0,
  brollComposeMessage: "",
  brollComposeError: null,
  brollComposeUploadRetryable: false,
};

export const useAppStore = create<AppStoreState>((set, get) => ({
  backendHealth: null,
  backendHealthError: null,
  backendHealthErrorTitle: null,
  limitsConfig: null,
  setBackendHealth: (health, error = null, errorTitle = null) =>
    set({
      backendHealth: health,
      backendHealthError: error,
      backendHealthErrorTitle: errorTitle,
    }),
  setLimitsConfig: (limits) => set({ limitsConfig: limits }),

  sourceVideo: null,
  processedVideo: null,
  backgroundImage: null,
  effect: "blur",
  blurLevel: "medium",
  previewMode: "comparison",
  uploadProgress: null,
  uploadStatusMessage: null,
  processingJobId: null,
  processingStatus: "idle",
  processingStage: null,
  processingProgress: 0,
  processingMessage: "Ready",
  processingError: null,
  processingUploadRetryable: false,

  brollTargetVideo: null,
  brollOutputVideo: null,
  ...initialBrollData,

  setSourceVideo: (video) =>
    set({
      sourceVideo: video,
      processedVideo: null,
      processingJobId: null,
      processingStatus: "idle",
      processingStage: null,
      processingProgress: 0,
      processingMessage: "Ready",
      processingError: null,
      processingUploadRetryable: false,
    }),

  setProcessedVideo: (video) => set({ processedVideo: video }),
  setBackgroundImage: (bg) => {
    const prevUrl = get().backgroundImage?.previewLocalUrl;
    if (prevUrl && prevUrl !== bg?.previewLocalUrl) {
      URL.revokeObjectURL(prevUrl);
    }
    set({ backgroundImage: bg });
  },
  setEffect: (effect) => set({ effect }),
  setBlurLevel: (blurLevel) => set({ blurLevel }),
  setPreviewMode: (previewMode) => set({ previewMode }),
  setUploadProgress: (uploadProgress, statusMessage = null) =>
    set({
      uploadProgress,
      uploadStatusMessage: uploadProgress === null ? null : statusMessage,
    }),
  setProcessingState: (patch) => set(patch),

  transferProcessedToBroll: () => {
    const { processedVideo } = get();
    if (!processedVideo) return;
    set({
      brollTargetVideo: processedVideo,
      brollOutputVideo: null,
      ...initialBrollData,
    });
  },

  setBrollTargetVideo: (video) =>
    set({
      brollTargetVideo: video,
      brollOutputVideo: null,
      ...initialBrollData,
    }),

  setBrollOutputVideo: (video) =>
    set({
      brollOutputVideo: video,
      processedVideo: video ?? get().processedVideo,
    }),

  setBrollTranscriptionState: (patch) => set(patch),
  setKeywordsState: (keywords, error = null) =>
    set({ keywords, keywordsError: error }),
  setSuggestedState: (suggestedClips, error = null) =>
    set({ suggestedClips, suggestedError: error }),
  setManualState: (manualQuery, manualClips, error = null) =>
    set({ manualQuery, manualClips, manualError: error }),

  toggleClipSelection: (clip) => {
    const current = get().selectedClips;
    const exists = current.some((c) => String(c.id) === String(clip.id));
    if (exists) {
      set({
        selectedClips: current.filter((c) => String(c.id) !== String(clip.id)),
        placements: get().placements.filter((p) => String(p.clip.id) !== String(clip.id)),
      });
    } else {
      set({ selectedClips: [...current, clip] });
    }
  },

  removeSelectedClip: (clipId) =>
    set({
      selectedClips: get().selectedClips.filter((c) => String(c.id) !== String(clipId)),
      placements: get().placements.filter((p) => String(p.clip.id) !== String(clipId)),
    }),

  setPlacements: (placements) => set({ placements }),

  updatePlacementTime: (clipId, start, end) =>
    set({
      placements: get().placements.map((p) =>
        String(p.clip.id) === String(clipId)
          ? {
              ...p,
              start,
              end,
              duration: Math.max(0, Number((end - start).toFixed(2))),
            }
          : p
      ),
    }),

  setBrollComposeState: (patch) => set(patch),

  resetAll: () => {
    const prevUrl = get().backgroundImage?.previewLocalUrl;
    if (prevUrl) {
      URL.revokeObjectURL(prevUrl);
    }
    set({
      sourceVideo: null,
      processedVideo: null,
      backgroundImage: null,
      effect: "blur",
      blurLevel: "medium",
      previewMode: "comparison",
      uploadProgress: null,
      processingJobId: null,
      processingStatus: "idle",
      processingStage: null,
      processingProgress: 0,
      processingMessage: "Ready",
      processingError: null,
      processingUploadRetryable: false,
      brollTargetVideo: null,
      brollOutputVideo: null,
      ...initialBrollData,
    });
  },
}));
