import { create } from "zustand";
import type {
  BlurLevel,
  CalculatedPlacement,
  EffectType,
  HealthResponse,
  JobStatus,
  LimitsConfigResponse,
  MediaTypeFilter,
  StockClip,
  TimelineSegment,
  TitleCardConfig,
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
  sourceVideoId?: string | null;
  effectApplied?: string | null;
}

export interface BackgroundImageAsset {
  videoId: string;
  objectKey: string;
  filename: string;
  sizeBytes: number;
  previewLocalUrl?: string;
}

export const WORKSPACE_STORAGE_KEY = "aideo_workspace_state_v1";

interface PersistedWorkspaceSnapshot {
  sourceVideo: VideoAsset | null;
  processedVideo: VideoAsset | null;
  backgroundImage: Omit<BackgroundImageAsset, "previewLocalUrl"> | null;
  effect: EffectType;
  blurLevel: BlurLevel;
  previewMode: "comparison" | "processed_only";
  processingJobId: string | null;
  processingStatus: JobStatus | "idle";
  processingStage: string | null;
  processingProgress: number;
  processingMessage: string;
  processingUploadRetryable: boolean;
  processingInterrupted: boolean;
  processingCanRetryFromSource: boolean;
  settingsChangedSinceProcess: boolean;
  brollTargetVideo: VideoAsset | null;
  brollOutputVideo: VideoAsset | null;
  brollTranscriptionJobId: string | null;
  brollTranscriptionStatus: JobStatus | "idle";
  brollComposeJobId: string | null;
  brollComposeStatus: JobStatus | "idle";
  brollComposeStage: string | null;
  brollComposeProgress: number;
}

export function loadPersistedWorkspace(): Partial<PersistedWorkspaceSnapshot> {
  if (typeof window === "undefined" || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<PersistedWorkspaceSnapshot>;
    if (!parsed || typeof parsed !== "object") return {};
    return parsed;
  } catch {
    return {};
  }
}

export function clearPersistedWorkspace(): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    window.localStorage.removeItem(WORKSPACE_STORAGE_KEY);
  } catch {
    // Ignore storage access errors in restricted contexts
  }
}

function savePersistedWorkspace(state: AppStoreState): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  const hasAnyState = Boolean(
    state.sourceVideo ||
      state.processedVideo ||
      state.backgroundImage ||
      state.processingJobId ||
      state.brollTargetVideo ||
      state.brollOutputVideo ||
      state.brollTranscriptionJobId ||
      state.brollComposeJobId
  );
  if (!hasAnyState) {
    clearPersistedWorkspace();
    return;
  }
  const snapshot: PersistedWorkspaceSnapshot = {
    sourceVideo: state.sourceVideo,
    processedVideo: state.processedVideo,
    backgroundImage: state.backgroundImage
      ? {
          videoId: state.backgroundImage.videoId,
          objectKey: state.backgroundImage.objectKey,
          filename: state.backgroundImage.filename,
          sizeBytes: state.backgroundImage.sizeBytes,
        }
      : null,
    effect: state.effect,
    blurLevel: state.blurLevel,
    previewMode: state.previewMode,
    processingJobId: state.processingJobId,
    processingStatus: state.processingStatus,
    processingStage: state.processingStage,
    processingProgress: state.processingProgress,
    processingMessage: state.processingMessage,
    processingUploadRetryable: state.processingUploadRetryable,
    processingInterrupted: state.processingInterrupted,
    processingCanRetryFromSource: state.processingCanRetryFromSource,
    settingsChangedSinceProcess: state.settingsChangedSinceProcess,
    brollTargetVideo: state.brollTargetVideo,
    brollOutputVideo: state.brollOutputVideo,
    brollTranscriptionJobId: state.brollTranscriptionJobId,
    brollTranscriptionStatus: state.brollTranscriptionStatus,
    brollComposeJobId: state.brollComposeJobId,
    brollComposeStatus: state.brollComposeStatus,
    brollComposeStage: state.brollComposeStage,
    brollComposeProgress: state.brollComposeProgress,
  };
  try {
    window.localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore quota or storage errors
  }
}

interface AppStoreState {
  // Connectivity & backend limits
  isOnline: boolean;
  connectionPaused: boolean;
  backendHealth: HealthResponse | null;
  backendHealthError: string | null;
  backendHealthErrorTitle: string | null;
  limitsConfig: LimitsConfigResponse | null;
  setNetworkState: (patch: Partial<{ isOnline: boolean; connectionPaused: boolean }>) => void;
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
  processingInterrupted: boolean;
  processingCanRetryFromSource: boolean;
  settingsChangedSinceProcess: boolean;
  videoDeleting: boolean;
  videoDeleteError: string | null;
  workspaceResetting: boolean;
  workspaceResetError: string | null;
  workspaceNotice: string | null;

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
  manualPage: number;
  manualClips: StockClip[] | null;
  manualError: string | null;
  mediaFilter: MediaTypeFilter;
  selectedClips: StockClip[];
  placements: CalculatedPlacement[];
  timelineSegments: TimelineSegment[];
  introConfig: TitleCardConfig;
  outroConfig: TitleCardConfig;
  previewSegmentId: string | null;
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
    processingInterrupted: boolean;
    processingCanRetryFromSource: boolean;
    settingsChangedSinceProcess: boolean;
  }>) => void;
  setVideoDeletingState: (patch: Partial<{
    videoDeleting: boolean;
    videoDeleteError: string | null;
    workspaceNotice: string | null;
  }>) => void;
  setWorkspaceResetState: (patch: Partial<{
    workspaceResetting: boolean;
    workspaceResetError: string | null;
    workspaceNotice: string | null;
  }>) => void;
  clearWorkspaceNotice: () => void;
  resetVideoWorkspace: () => void;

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
  setManualState: (
    query: string,
    clips: StockClip[] | null,
    error?: string | null,
    page?: number
  ) => void;
  setMediaFilter: (filter: MediaTypeFilter) => void;
  toggleClipSelection: (clip: StockClip) => void;
  removeSelectedClip: (clipId: number | string) => void;
  setPlacements: (placements: CalculatedPlacement[]) => void;
  updatePlacementTime: (clipId: number | string, start: number, end: number) => void;
  setIntroConfig: (patch: Partial<TitleCardConfig>) => void;
  setOutroConfig: (patch: Partial<TitleCardConfig>) => void;
  setPreviewSegmentId: (segmentId: string | null) => void;
  setTimelineSegments: (segments: TimelineSegment[]) => void;
  addTimelineSegment: (segment: Omit<TimelineSegment, "order">, insertAfterIndex?: number) => void;
  updateTimelineSegment: (segmentId: string, patch: Partial<TimelineSegment>) => void;
  removeTimelineSegment: (segmentId: string) => void;
  moveTimelineSegment: (index: number, direction: "up" | "down") => void;
  reorderTimelineSegments: (fromIndex: number, toIndex: number) => void;
  initOriginalTimelineSegment: (video: VideoAsset | null) => void;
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

const defaultIntroConfig: TitleCardConfig = {
  enabled: false,
  title: "",
  subtitle: "",
  duration: 4,
  image_url: null,
  image_id: null,
  thumbnail_url: null,
  fit_mode: "cover",
  background_color: "#14151F",
  attribution: null,
  transition: "none",
};

const defaultOutroConfig: TitleCardConfig = {
  enabled: false,
  title: "Thank You for Watching",
  subtitle: "Like, Share & Subscribe",
  duration: 4,
  image_url: null,
  image_id: null,
  thumbnail_url: null,
  fit_mode: "cover",
  background_color: "#14151F",
  attribution: null,
  transition: "none",
};

function normalizeOrders(segments: TimelineSegment[]): TimelineSegment[] {
  return segments.map((s, idx) => ({ ...s, order: idx }));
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
  manualPage: 1,
  manualClips: null,
  manualError: null,
  mediaFilter: "all" as MediaTypeFilter,
  selectedClips: [],
  placements: [],
  timelineSegments: [] as TimelineSegment[],
  introConfig: { ...defaultIntroConfig },
  outroConfig: { ...defaultOutroConfig },
  previewSegmentId: null as string | null,
  brollComposeJobId: null,
  brollComposeStatus: "idle" as const,
  brollComposeStage: null as string | null,
  brollComposeProgress: 0,
  brollComposeMessage: "",
  brollComposeError: null,
  brollComposeUploadRetryable: false,
};

const persistedInitial = loadPersistedWorkspace();

export const useAppStore = create<AppStoreState>((set, get) => ({
  isOnline: typeof navigator !== "undefined" ? navigator.onLine : true,
  connectionPaused: false,
  backendHealth: null,
  backendHealthError: null,
  backendHealthErrorTitle: null,
  limitsConfig: null,
  setNetworkState: (patch) => set(patch),
  setBackendHealth: (health, error = null, errorTitle = null) =>
    set({
      backendHealth: health,
      backendHealthError: error,
      backendHealthErrorTitle: errorTitle,
    }),
  setLimitsConfig: (limits) => set({ limitsConfig: limits }),

  sourceVideo: persistedInitial.sourceVideo ?? null,
  processedVideo: persistedInitial.processedVideo ?? null,
  backgroundImage: persistedInitial.backgroundImage ?? null,
  effect: persistedInitial.effect ?? "blur",
  blurLevel: persistedInitial.blurLevel ?? "medium",
  previewMode: persistedInitial.previewMode ?? "comparison",
  uploadProgress: null,
  uploadStatusMessage: null,
  processingJobId: persistedInitial.processingJobId ?? null,
  processingStatus: persistedInitial.processingStatus ?? "idle",
  processingStage: persistedInitial.processingStage ?? null,
  processingProgress: persistedInitial.processingProgress ?? 0,
  processingMessage: persistedInitial.processingMessage ?? "Ready",
  processingError: null,
  processingUploadRetryable: persistedInitial.processingUploadRetryable ?? false,
  processingInterrupted: persistedInitial.processingInterrupted ?? false,
  processingCanRetryFromSource: persistedInitial.processingCanRetryFromSource ?? false,
  settingsChangedSinceProcess: persistedInitial.settingsChangedSinceProcess ?? false,
  videoDeleting: false,
  videoDeleteError: null,
  workspaceResetting: false,
  workspaceResetError: null,
  workspaceNotice: null,

  brollTargetVideo: persistedInitial.brollTargetVideo ?? null,
  brollOutputVideo: persistedInitial.brollOutputVideo ?? null,
  ...initialBrollData,
  brollTranscriptionJobId: persistedInitial.brollTranscriptionJobId ?? null,
  brollTranscriptionStatus: persistedInitial.brollTranscriptionStatus ?? "idle",
  brollComposeJobId: persistedInitial.brollComposeJobId ?? null,
  brollComposeStatus: persistedInitial.brollComposeStatus ?? "idle",
  brollComposeStage: persistedInitial.brollComposeStage ?? null,
  brollComposeProgress: persistedInitial.brollComposeProgress ?? 0,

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
      processingInterrupted: false,
      processingCanRetryFromSource: false,
      settingsChangedSinceProcess: false,
      videoDeleteError: null,
      workspaceNotice: video ? null : get().workspaceNotice,
    }),

  setProcessedVideo: (video) => set({ processedVideo: video }),
  setBackgroundImage: (bg) => {
    const state = get();
    const prevUrl = state.backgroundImage?.previewLocalUrl;
    if (prevUrl && prevUrl !== bg?.previewLocalUrl) {
      URL.revokeObjectURL(prevUrl);
    }
    const shouldInvalidate =
      state.processingStatus === "completed" &&
      state.sourceVideo !== null &&
      state.backgroundImage?.objectKey !== bg?.objectKey;
    set({
      backgroundImage: bg,
      ...(shouldInvalidate
        ? {
            processedVideo: null,
            previewMode: "comparison" as const,
            processingJobId: null,
            processingStatus: "idle" as const,
            processingStage: null,
            processingProgress: 0,
            processingMessage: "Settings updated. Click Process Video to reprocess.",
            processingError: null,
            processingUploadRetryable: false,
            processingInterrupted: false,
            processingCanRetryFromSource: false,
            settingsChangedSinceProcess: true,
          }
        : {}),
    });
  },
  setEffect: (effect) => {
    const state = get();
    const shouldInvalidate =
      state.processingStatus === "completed" &&
      state.sourceVideo !== null &&
      state.effect !== effect;
    set({
      effect,
      ...(shouldInvalidate
        ? {
            processedVideo: null,
            previewMode: "comparison" as const,
            processingJobId: null,
            processingStatus: "idle" as const,
            processingStage: null,
            processingProgress: 0,
            processingMessage: "Settings updated. Click Process Video to reprocess.",
            processingError: null,
            processingUploadRetryable: false,
            processingInterrupted: false,
            processingCanRetryFromSource: false,
            settingsChangedSinceProcess: true,
          }
        : {}),
    });
  },
  setBlurLevel: (blurLevel) => {
    const state = get();
    const shouldInvalidate =
      state.processingStatus === "completed" &&
      state.sourceVideo !== null &&
      state.blurLevel !== blurLevel;
    set({
      blurLevel,
      ...(shouldInvalidate
        ? {
            processedVideo: null,
            previewMode: "comparison" as const,
            processingJobId: null,
            processingStatus: "idle" as const,
            processingStage: null,
            processingProgress: 0,
            processingMessage: "Settings updated. Click Process Video to reprocess.",
            processingError: null,
            processingUploadRetryable: false,
            processingInterrupted: false,
            processingCanRetryFromSource: false,
            settingsChangedSinceProcess: true,
          }
        : {}),
    });
  },
  setPreviewMode: (previewMode) => set({ previewMode }),
  setUploadProgress: (uploadProgress, statusMessage = null) =>
    set({
      uploadProgress,
      uploadStatusMessage: uploadProgress === null ? null : statusMessage,
    }),
  setProcessingState: (patch) => set(patch),
  setVideoDeletingState: (patch) => set(patch),
  setWorkspaceResetState: (patch) => set(patch),
  clearWorkspaceNotice: () =>
    set({ workspaceNotice: null, videoDeleteError: null, workspaceResetError: null }),
  resetVideoWorkspace: () => {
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
      uploadStatusMessage: null,
      processingJobId: null,
      processingStatus: "idle",
      processingStage: null,
      processingProgress: 0,
      processingMessage: "Ready",
      processingError: null,
      processingUploadRetryable: false,
      processingInterrupted: false,
      processingCanRetryFromSource: false,
      settingsChangedSinceProcess: false,
      connectionPaused: false,
      videoDeleting: false,
      videoDeleteError: null,
      workspaceResetting: false,
      workspaceResetError: null,
      brollTargetVideo: null,
      brollOutputVideo: null,
      ...initialBrollData,
    });
    clearPersistedWorkspace();
  },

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
  setManualState: (manualQuery, manualClips, error = null, manualPage = 1) =>
    set({ manualQuery, manualClips, manualError: error, manualPage }),
  setMediaFilter: (mediaFilter) => set({ mediaFilter }),

  toggleClipSelection: (clip) => {
    const current = get().selectedClips;
    const targetType = clip.media_type || "video";
    const exists = current.some(
      (c) => (c.media_type || "video") === targetType && String(c.id) === String(clip.id)
    );
    if (exists) {
      set({
        selectedClips: current.filter(
          (c) => !((c.media_type || "video") === targetType && String(c.id) === String(clip.id))
        ),
        placements: get().placements.filter(
          (p) =>
            !(
              (p.clip.media_type || "video") === targetType &&
              String(p.clip.id) === String(clip.id)
            )
        ),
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

  setIntroConfig: (patch) =>
    set({ introConfig: { ...get().introConfig, ...patch } }),
  setOutroConfig: (patch) =>
    set({ outroConfig: { ...get().outroConfig, ...patch } }),
  setPreviewSegmentId: (previewSegmentId) => set({ previewSegmentId }),
  setTimelineSegments: (segments) => set({ timelineSegments: normalizeOrders(segments) }),

  addTimelineSegment: (segment, insertAfterIndex) => {
    const current = [...get().timelineSegments];
    const nextSeg: TimelineSegment = { ...segment, order: current.length };
    if (
      typeof insertAfterIndex === "number" &&
      insertAfterIndex >= -1 &&
      insertAfterIndex < current.length
    ) {
      current.splice(insertAfterIndex + 1, 0, nextSeg);
    } else {
      current.push(nextSeg);
    }
    set({
      timelineSegments: normalizeOrders(current),
      previewSegmentId: nextSeg.segment_id,
    });
  },

  updateTimelineSegment: (segmentId, patch) =>
    set({
      timelineSegments: get().timelineSegments.map((s) =>
        s.segment_id === segmentId ? { ...s, ...patch } : s
      ),
    }),

  removeTimelineSegment: (segmentId) => {
    const filtered = get().timelineSegments.filter((s) => s.segment_id !== segmentId);
    set({
      timelineSegments: normalizeOrders(filtered),
      previewSegmentId:
        get().previewSegmentId === segmentId
          ? filtered[0]?.segment_id ?? null
          : get().previewSegmentId,
    });
  },

  moveTimelineSegment: (index, direction) => {
    const target = direction === "up" ? index - 1 : index + 1;
    get().reorderTimelineSegments(index, target);
  },

  reorderTimelineSegments: (fromIndex, toIndex) => {
    const list = [...get().timelineSegments];
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= list.length ||
      toIndex >= list.length ||
      fromIndex === toIndex
    ) {
      return;
    }
    const [moved] = list.splice(fromIndex, 1);
    list.splice(toIndex, 0, moved);
    set({ timelineSegments: normalizeOrders(list) });
  },

  initOriginalTimelineSegment: (video) => {
    if (!video) return;
    const dur = Math.max(1, Number((video.metadata?.duration ?? 5).toFixed(1)));
    const seg: TimelineSegment = {
      segment_id: `orig_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      segment_type: "original_video",
      order: 0,
      source_asset_id: video.videoId,
      source_url: video.previewUrl,
      title: video.filename,
      start_time: 0,
      duration: dur,
      width: video.metadata?.width ?? null,
      height: video.metadata?.height ?? null,
      fit_mode: "contain",
      transition: "none",
      provider: "uploaded",
    };
    set({
      timelineSegments: [seg],
      previewSegmentId: seg.segment_id,
    });
  },

  setBrollComposeState: (patch) => set(patch),

  resetAll: () => {
    get().resetVideoWorkspace();
    set({ workspaceNotice: null, connectionPaused: false });
    clearPersistedWorkspace();
  },
}));

useAppStore.subscribe((state) => {
  savePersistedWorkspace(state);
});
