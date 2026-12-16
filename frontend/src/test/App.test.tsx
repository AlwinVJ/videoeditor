import type React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AideoLogo } from "@/components/common/AideoLogo";
import { AppLayout } from "@/layouts/AppLayout";
import { DashboardPage } from "@/pages/DashboardPage";
import { EditorPage } from "@/pages/EditorPage";
import { BrollPage } from "@/pages/BrollPage";
import { PreviewPage } from "@/pages/PreviewPage";
import { AboutPage } from "@/pages/AboutPage";
import { ErrorBoundary } from "@/components/common/ErrorBoundary";
import { VideoPlayer } from "@/components/preview/VideoPlayer";
import { NotFoundPage } from "@/pages/NotFoundPage";
import axios from "axios";
import { apiClient, classifyApiConnectionError, extractApiErrorMessage } from "@/services/apiClient";
import { isValidHealthResponse } from "@/services/healthService";
import { UploadCancelledError, uploadAssetToB2, type UploadStatusState } from "@/services/uploadService";
import { GENERIC_ERROR_MESSAGE, sanitizeDiagnosticString } from "@/utils/errors";
import { useAppStore, WORKSPACE_STORAGE_KEY } from "@/store/useAppStore";
import { useEditorWorkflow } from "@/hooks/useWorkflowHandlers";
import * as healthService from "@/services/healthService";
import * as processingService from "@/services/processingService";
import * as videoService from "@/services/videoService";

const MOCK_LIMITS = {
  max_upload_size_mb: 1024,
  max_upload_size_bytes: 1073741824,
  max_upload_size_display: "1 GB",
  max_concurrent_jobs: 2,
  presigned_url_expiry_seconds: 900,
  max_video_duration_seconds: 600,
  multipart_threshold_bytes: 16 * 1024 * 1024,
  multipart_part_size_bytes: 16 * 1024 * 1024,
  allowed_video_extensions: [".avi", ".mov", ".mp4"],
  allowed_image_extensions: [".jpeg", ".jpg", ".png"],
};

describe("AIdeo Frontend Application", () => {
  beforeEach(() => {
    useAppStore.getState().resetAll();
    vi.restoreAllMocks();
    vi.spyOn(healthService, "fetchBackendHealth").mockResolvedValue({
      status: "ok",
      app_name: "AIdeo API",
      environment: "test",
      checked_at: "2026-12-11T19:00:00Z",
      services: {
        storage_configured: true,
        groq_configured: true,
        pixabay_configured: true,
        ffmpeg_available: true,
      },
      service_details: {
        storage: {
          status: "connected",
          configured: true,
          available: true,
          message: "Backblaze B2 bucket is reachable.",
        },
        groq: {
          status: "configured",
          configured: true,
          available: true,
          message: "GROQ_API_KEY configured.",
        },
        pixabay: {
          status: "configured",
          configured: true,
          available: true,
          message: "PIXABAY_API_KEY configured.",
        },
        ffmpeg: {
          status: "connected",
          configured: true,
          available: true,
          version: "7.1",
          message: "FFmpeg ready (7.1).",
        },
      },
      limits: MOCK_LIMITS,
      warnings: [],
    });
    vi.spyOn(healthService, "fetchLimitsConfig").mockResolvedValue(MOCK_LIMITS);
  });

  function renderWithRouter(initialEntry = "/", extraProps?: {
    editorHandlers?: Parameters<typeof EditorPage>[0]["handlers"];
    previewHandlers?: Parameters<typeof PreviewPage>[0]["handlers"];
  }) {
    return render(
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/editor" element={<EditorPage handlers={extraProps?.editorHandlers} />} />
            <Route path="/broll" element={<BrollPage />} />
            <Route path="/preview" element={<PreviewPage handlers={extraProps?.previewHandlers} />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    );
  }

  it("renders sidebar branding, main dashboard title, and workspace entry points", async () => {
    renderWithRouter("/");

    expect(screen.getByText("YOUR STUDIO")).toBeInTheDocument();
    expect(screen.getByText(/Welcome back\./i)).toBeInTheDocument();
    expect(screen.getByText(/What are we cutting today\?/i)).toBeInTheDocument();
    expect(screen.getByText("Recent videos")).toBeInTheDocument();
    expect(screen.getByText("Start Editing")).toBeInTheDocument();
    expect(screen.queryByText("Settings")).not.toBeInTheDocument();
    expect(screen.queryByText("Engine Ready")).not.toBeInTheDocument();
  });

  it("navigates between Dashboard, Editor, AI B-roll, and About pages without Settings", async () => {
    renderWithRouter("/");

    fireEvent.click(screen.getByText("Start Editing"));
    expect(screen.getByText("VIDEO EDITOR")).toBeInTheDocument();
    expect(screen.getByText("Edit Settings")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Blur background/i })).toBeInTheDocument();

    fireEvent.click(screen.getByText("AI B-roll", { selector: "nav span" }));
    expect(screen.getByText("Fill in the picture")).toBeInTheDocument();
    expect(screen.getByText("Transcript")).toBeInTheDocument();
    expect(screen.getByText("Sequence")).toBeInTheDocument();

    fireEvent.click(screen.getByText("About", { selector: "nav span" }));
    expect(screen.getByText("Make every frame count.")).toBeInTheDocument();
    expect(screen.getByText(/Your story\. Your vision\./i)).toBeInTheDocument();
  });

  it("handles video upload, effect settings, processing status, and preview/download", async () => {
    const mockUpload = vi.fn().mockResolvedValue(undefined);
    const mockProcess = vi.fn().mockResolvedValue(undefined);
    const mockDownload = vi.fn().mockResolvedValue(undefined);

    const { container } = renderWithRouter("/editor", {
      editorHandlers: {
        onUploadVideo: mockUpload,
        onUploadBgImage: vi.fn(),
        onProcessVideo: mockProcess,
        onDownloadProcessed: mockDownload,
        onRefreshVideoUrls: vi.fn(),
      },
    });

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).toBeTruthy();

    const file = new File(["video-data"], "demo.mp4", { type: "video/mp4" });
    fireEvent.change(fileInput, { target: { files: [file] } });
    await waitFor(() => expect(mockUpload).toHaveBeenCalledWith(file));

    // Simulate uploaded & processing states in store
    useAppStore.getState().setSourceVideo({
      videoId: "vid_1",
      objectKey: "uploads/vid_1/original.mp4",
      filename: "demo.mp4",
      sizeBytes: 1024000,
      contentType: "video/mp4",
      previewUrl: "https://b2.example.com/orig.mp4",
      metadata: { width: 1280, height: 720, fps: 30, total_frames: 300, duration: 10 },
      isProcessed: false,
    });

    useAppStore.getState().setProcessingState({
      processingStatus: "processing",
      processingProgress: 45,
      processingMessage: "Processing video frames (45%)...",
    });

    await waitFor(() => {
      expect(screen.getByText("Processing video... 45%")).toBeInTheDocument();
    });

    // Simulate error state
    useAppStore.getState().setProcessingState({
      processingStatus: "failed",
      processingError: "Simulated FFmpeg failure",
    });

    await waitFor(() => {
      expect(screen.getByText(GENERIC_ERROR_MESSAGE)).toBeInTheDocument();
      expect(screen.queryByText(/FFmpeg/i)).not.toBeInTheDocument();
    });

    // Simulate completed video & navigate to preview
    useAppStore.getState().setProcessingState({
      processingStatus: "completed",
      processingProgress: 100,
      processingError: null,
    });
    useAppStore.getState().setProcessedVideo({
      videoId: "vid_2",
      objectKey: "processed/job_1/output.mp4",
      filename: "processed_demo.mp4",
      downloadFilename: "processed_demo.mp4",
      sizeBytes: 2048000,
      contentType: "video/mp4",
      previewUrl: "https://b2.example.com/out.mp4",
      metadata: { width: 1280, height: 720, fps: 30, total_frames: 300, duration: 10 },
      isProcessed: true,
    });

    await waitFor(() => {
      expect(screen.getByText("Download Video").closest("button")).not.toBeDisabled();
    });
    fireEvent.click(screen.getByText("Download Video"));
    expect(mockDownload).toHaveBeenCalledTimes(1);
  });

  it("renders preview & export details and triggers download", async () => {
    const mockDl = vi.fn().mockResolvedValue(undefined);
    useAppStore.getState().setProcessedVideo({
      videoId: "vid_out",
      objectKey: "processed/job_1/output.mp4",
      filename: "processed_Module_24.mp4",
      downloadFilename: "processed_Module_24.mp4",
      sizeBytes: 3145728,
      contentType: "video/mp4",
      previewUrl: "https://b2.example.com/out.mp4",
      metadata: { width: 1920, height: 1080, fps: 30, total_frames: 600, duration: 20 },
      isProcessed: true,
    });

    renderWithRouter("/preview", {
      previewHandlers: {
        onDownloadVideo: mockDl,
        onRefreshPreviewUrls: vi.fn(),
      },
    });

    expect(screen.getByText("processed_Module_24.mp4")).toBeInTheDocument();
    expect(screen.getByText("1920×1080")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Download Video"));
    expect(mockDl).toHaveBeenCalledWith("vid_out");
  });

  it("stays visible when health check fails or returns HTML", async () => {
    vi.mocked(healthService.fetchBackendHealth).mockRejectedValue(
      new Error("VITE_API_BASE_URL is not configured.")
    );
    expect(isValidHealthResponse("<!doctype html><html></html>")).toBe(false);
    expect(isValidHealthResponse({ status: "ok" })).toBe(false);

    renderWithRouter("/");
    await waitFor(() => {
      expect(screen.getByText(GENERIC_ERROR_MESSAGE)).toBeInTheDocument();
      expect(screen.queryByText(/Backend API Unreachable/i)).not.toBeInTheDocument();
    });
    expect(screen.getByText("Start Editing")).toBeInTheDocument();
  });

  it("catches uncaught child errors in ErrorBoundary instead of showing blank screen", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    function BrokenWidget(): React.ReactElement {
      if (Date.now() > 0) {
        throw new Error("Simulated render crash");
      }
      return <div />;
    }

    render(
      <ErrorBoundary fallbackTitle="Workspace Rendering Error">
        <BrokenWidget />
      </ErrorBoundary>
    );

    expect(screen.getByText("Workspace Rendering Error")).toBeInTheDocument();
    expect(screen.getByText(GENERIC_ERROR_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByText("Simulated render crash")).not.toBeInTheDocument();
    spy.mockRestore();
  });

  it("renders NotFoundPage for unknown routes", () => {
    render(
      <MemoryRouter initialEntries={["/unknown-route"]}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByText("Page Not Found")).toBeInTheDocument();
  });

  it("validates unsupported formats and oversized files in VideoDropzone", () => {
    const mockUpload = vi.fn().mockResolvedValue(undefined);
    const { container } = renderWithRouter("/editor", {
      editorHandlers: {
        onUploadVideo: mockUpload,
        onUploadBgImage: vi.fn(),
        onProcessVideo: vi.fn(),
        onDownloadProcessed: vi.fn(),
        onRefreshVideoUrls: vi.fn(),
      },
    });

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const badFile = new File(["bad"], "malware.exe", { type: "application/octet-stream" });
    fireEvent.change(fileInput, { target: { files: [badFile] } });

    expect(screen.getByText(/Unsupported file format/i)).toBeInTheDocument();
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it("supports B-roll transcription, manual search, clip selection, and composition triggers", async () => {
    const onTranscribe = vi.fn().mockResolvedValue(undefined);
    const onSearchManual = vi.fn().mockResolvedValue(undefined);
    const onSyncPlacements = vi.fn().mockResolvedValue(undefined);
    const onComposeBroll = vi.fn().mockResolvedValue(undefined);

    useAppStore.getState().setBrollTargetVideo({
      videoId: "vid_b1",
      objectKey: "uploads/vid_b1/original.mp4",
      filename: "clip.mp4",
      sizeBytes: 1024,
      contentType: "video/mp4",
      previewUrl: "https://b2.example.com/clip.mp4",
      metadata: { width: 1280, height: 720, fps: 30, total_frames: 300, duration: 10 },
      isProcessed: false,
    });
    useAppStore.getState().setManualState("nature", [
      {
        id: 777,
        tags: "forest, trees",
        duration: 5,
        duration_formatted: "00:05",
        width: 1920,
        height: 1080,
        resolution: "1920×1080",
        thumbnail_url: "https://cdn.pixabay.com/forest.jpg",
        preview_url: "https://cdn.pixabay.com/forest.mp4",
        download_url: "https://cdn.pixabay.com/forest_hd.mp4",
        page_url: "https://pixabay.com/videos/777/",
        user: "filmer",
        keyword: "nature",
        source_type: "manual",
      },
    ]);

    render(
      <MemoryRouter initialEntries={["/broll"]}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route
              path="/broll"
              element={
                <BrollPage
                  handlers={{
                    onUploadBrollVideo: vi.fn(),
                    onTranscribe,
                    onGenerateKeywords: vi.fn(),
                    onSearchSuggested: vi.fn(),
                    onSearchManual,
                    onSyncPlacements,
                    onComposeBroll,
                    onRefreshBrollVideoUrl: vi.fn(),
                  }}
                />
              }
            />
          </Route>
        </Routes>
      </MemoryRouter>
    );

    fireEvent.click(screen.getByText("Start Transcription"));
    expect(onTranscribe).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText(/Manual Results/i));
    fireEvent.click(screen.getByText("Select Clip"));
    await waitFor(() => expect(onSyncPlacements).toHaveBeenCalled());

    useAppStore.getState().setPlacements([
      {
        clip: useAppStore.getState().selectedClips[0],
        start: 1,
        end: 4,
        duration: 3,
        segment_index: 0,
        text: "Nature cutaway",
      },
    ]);

    expect(screen.getByText("Generate B-roll").closest("button")).not.toBeDisabled();
    fireEvent.click(screen.getByText("Generate B-roll"));
    expect(onComposeBroll).toHaveBeenCalledTimes(1);
  });

  it("enforces exact 1 GB upload limit without allocating large files", async () => {
    const mockUpload = vi.fn().mockResolvedValue(undefined);
    const { container } = renderWithRouter("/editor", {
      editorHandlers: {
        onUploadVideo: mockUpload,
        onUploadBgImage: vi.fn(),
        onProcessVideo: vi.fn(),
        onDownloadProcessed: vi.fn(),
        onRefreshVideoUrls: vi.fn(),
      },
    });

    await waitFor(() => {
      expect(screen.getByText(/up to 1 GB/i)).toBeInTheDocument();
    });

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;

    // 1 byte over 1 GB (1,073,741,825) is rejected locally
    const oversizedFile = new File(["stub"], "too_big.mp4", { type: "video/mp4" });
    Object.defineProperty(oversizedFile, "size", { value: 1073741825 });
    fireEvent.change(fileInput, { target: { files: [oversizedFile] } });
    expect(screen.getByText(/exceeds maximum size limit of 1 GB/i)).toBeInTheDocument();
    expect(mockUpload).not.toHaveBeenCalled();

    // Exact 1 GB (1,073,741,824) is accepted
    const exact1GbFile = new File(["stub"], "exact_1gb.mp4", { type: "video/mp4" });
    Object.defineProperty(exact1GbFile, "size", { value: 1073741824 });
    fireEvent.change(fileInput, { target: { files: [exact1GbFile] } });
    await waitFor(() => expect(mockUpload).toHaveBeenCalledWith(exact1GbFile));
  });

  it("handles multipart upload retries, aggregate progress, and abort cancellation", async () => {
    const postSpy = vi.spyOn(apiClient, "post").mockImplementation(async (url) => {
      if (url === "/api/uploads/multipart/init") {
        return {
          data: {
            upload_id: "upl_1",
            video_id: "vid_m1",
            object_key: "uploads/vid_m1/original.mp4",
            b2_upload_id: "b2_1",
            part_size_bytes: 16 * 1024 * 1024,
            total_parts: 2,
            expires_in_seconds: 900,
          },
        } as never;
      }
      if (url === "/api/uploads/multipart/presign-part") {
        return {
          data: {
            object_key: "uploads/vid_m1/original.mp4",
            b2_upload_id: "b2_1",
            part_number: 1,
            upload_url: "https://b2-mock/part",
            expires_in_seconds: 900,
          },
        } as never;
      }
      if (url === "/api/uploads/multipart/complete") {
        return {
          data: {
            video_id: "vid_m1",
            object_key: "uploads/vid_m1/original.mp4",
            asset_kind: "video",
            status: "uploaded",
            filename: "large.mp4",
            size_bytes: 20 * 1024 * 1024,
            content_type: "video/mp4",
            preview_url: "https://b2-mock/preview.mp4",
            metadata: null,
          },
        } as never;
      }
      return { data: { aborted: true } } as never;
    });

    let putAttempt = 0;
    const putSpy = vi.spyOn(axios, "put").mockImplementation(async (_url, _data, cfg) => {
      putAttempt += 1;
      if (putAttempt === 1) {
        throw new Error("Transient part failure");
      }
      cfg?.onUploadProgress?.({ loaded: 10 * 1024 * 1024, total: 10 * 1024 * 1024 } as never);
      return { headers: { etag: `"etag-${putAttempt}"` } } as never;
    });

    const largeFile = new File(["chunk"], "large.mp4", { type: "video/mp4" });
    Object.defineProperty(largeFile, "size", { value: 20 * 1024 * 1024 });
    const progressEvents: number[] = [];

    const completed = await uploadAssetToB2(largeFile, "video", {
      onProgress: (pct) => progressEvents.push(pct),
    });

    expect(completed.video_id).toBe("vid_m1");
    expect(putAttempt).toBe(3); // Part 1 failed once and retried + Part 2 succeeded
    expect(progressEvents[progressEvents.length - 1]).toBe(100);

    // Verify abort cancels and posts /api/uploads/multipart/abort
    const abortCtrl = new AbortController();
    putSpy.mockImplementationOnce(async () => {
      abortCtrl.abort();
      throw new axios.Cancel("Cancelled");
    });
    await expect(
      uploadAssetToB2(largeFile, "video", { signal: abortCtrl.signal })
    ).rejects.toBeInstanceOf(UploadCancelledError);
    expect(postSpy).toHaveBeenCalledWith("/api/uploads/multipart/abort", {
      object_key: "uploads/vid_m1/original.mp4",
      b2_upload_id: "b2_1",
    });
  });

  it("distinguishes connection_refused, cors_error, and configuration_error in connectivity diagnostics", async () => {
    const missingUrl = await classifyApiConnectionError(new Error("fail"), "");
    expect(missingUrl.category).toBe("configuration_error");
    expect(missingUrl.title).toBe("Configuration Error");

    const networkErr = new axios.AxiosError("Network Error", "ERR_NETWORK");
    const fetchMock = vi.spyOn(globalThis, "fetch");

    // Server unreachable -> Backend Offline (connection refused)
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const refused = await classifyApiConnectionError(networkErr, "http://localhost:8000");
    expect(refused.category).toBe("connection_refused");
    expect(refused.title).toBe("Backend Offline");
    expect(refused.message).not.toMatch(/CORS/i);

    // Server responds to no-cors probe -> CORS Policy Blocked
    fetchMock.mockResolvedValueOnce({} as Response);
    const corsBlocked = await classifyApiConnectionError(networkErr, "http://localhost:8000");
    expect(corsBlocked.category).toBe("cors_error");
    expect(corsBlocked.title).toBe("CORS Policy Blocked");
  });

  it("reports B2 CORS/network error instead of blaming FastAPI and preserves error across multipart abort", async () => {
    const postSpy = vi.spyOn(apiClient, "post").mockImplementation(async (url) => {
      if (url === "/api/uploads/multipart/init") {
        return {
          data: {
            upload_id: "upl_cors",
            video_id: "vid_cors",
            object_key: "uploads/vid_cors/original.mp4",
            b2_upload_id: "b2_cors",
            part_size_bytes: 16 * 1024 * 1024,
            total_parts: 2,
            expires_in_seconds: 900,
          },
        } as never;
      }
      if (url === "/api/uploads/multipart/presign-part") {
        return {
          data: {
            object_key: "uploads/vid_cors/original.mp4",
            b2_upload_id: "b2_cors",
            part_number: 1,
            upload_url: "https://s3.us-west-004.backblazeb2.com/AIdeo-bucket/part1",
            expires_in_seconds: 900,
          },
        } as never;
      }
      return { data: { aborted: true } } as never;
    });

    vi.spyOn(axios, "put").mockRejectedValue(new axios.AxiosError("Network Error", "ERR_NETWORK"));

    const largeFile = new File(["chunk"], "b2_cors_test.mp4", { type: "video/mp4" });
    Object.defineProperty(largeFile, "size", { value: 20 * 1024 * 1024 });
    const states: UploadStatusState[] = [];

    let caught: (Error & { category?: string }) | null = null;
    try {
      await uploadAssetToB2(largeFile, "video", {
        onStateChange: (s) => states.push(s),
      });
    } catch (err) {
      caught = err as Error & { category?: string };
    }

    expect(caught).not.toBeNull();
    expect(caught?.message).toBe(GENERIC_ERROR_MESSAGE);
    expect(caught?.category).toBe("cors_or_network");
    expect(caught?.message).not.toMatch(/FastAPI|localhost:8000|Backblaze/i);
    expect(postSpy).toHaveBeenCalledWith("/api/uploads/multipart/abort", {
      object_key: "uploads/vid_cors/original.mp4",
      b2_upload_id: "b2_cors",
    });
    expect(states[0]?.phase).toBe("initializing");
    expect(states.some((s) => s.phase === "retrying")).toBe(true);
    expect(states[states.length - 1]?.phase).toBe("failed");
    expect(states[states.length - 1]?.message).toBe(GENERIC_ERROR_MESSAGE);
  });

  it("stops immediately on missing ETag or permanent 403, and retries ExpiredToken with fresh presigned URL", async () => {
    const postSpy = vi.spyOn(apiClient, "post").mockImplementation(async (url, body) => {
      if (url === "/api/uploads/multipart/init") {
        return {
          data: {
            upload_id: "upl_p2",
            video_id: "vid_p2",
            object_key: "uploads/vid_p2/original.mp4",
            b2_upload_id: "b2_p2",
            part_size_bytes: 16 * 1024 * 1024,
            total_parts: 2,
            expires_in_seconds: 900,
          },
        } as never;
      }
      if (url === "/api/uploads/multipart/presign-part") {
        const partNumber = (body as { part_number: number }).part_number;
        return {
          data: {
            object_key: "uploads/vid_p2/original.mp4",
            b2_upload_id: "b2_p2",
            part_number: partNumber,
            upload_url: `https://s3.us-west-004.backblazeb2.com/AIdeo-bucket/part${partNumber}`,
            expires_in_seconds: 900,
          },
        } as never;
      }
      if (url === "/api/uploads/multipart/complete") {
        return {
          data: {
            video_id: "vid_p2",
            object_key: "uploads/vid_p2/original.mp4",
            asset_kind: "video",
            status: "uploaded",
            filename: "two_parts.mp4",
            size_bytes: 18 * 1024 * 1024,
            content_type: "video/mp4",
            preview_url: "https://b2-mock/preview.mp4",
            metadata: null,
          },
        } as never;
      }
      return { data: { aborted: true } } as never;
    });

    const largeFile = new File(["chunk"], "two_parts.mp4", { type: "video/mp4" });
    Object.defineProperty(largeFile, "size", { value: 18 * 1024 * 1024 });

    // 1. Missing ETag fails permanently without retrying a failed part (<=2 concurrent PUTs, zero retries)
    const putSpy = vi.spyOn(axios, "put").mockResolvedValue({ status: 200, headers: {} } as never);
    let etagErr: (Error & { category?: string }) | null = null;
    try {
      await uploadAssetToB2(largeFile, "video");
    } catch (err) {
      etagErr = err as Error & { category?: string };
    }
    expect(etagErr?.message).toBe(GENERIC_ERROR_MESSAGE);
    expect(etagErr?.category).toBe("etag_unavailable");
    expect(putSpy.mock.calls.length).toBeLessThanOrEqual(2);

    // 2. ExpiredToken on Part 2 triggers fresh presign-part + succeeds cleanly in ascending order
    let part2Attempts = 0;
    putSpy.mockReset();
    putSpy.mockImplementation(async (url) => {
      if (String(url).includes("part2")) {
        part2Attempts += 1;
        if (part2Attempts === 1) {
          throw new axios.AxiosError("Forbidden", "ERR_BAD_REQUEST", undefined, undefined, {
            status: 403,
            statusText: "Forbidden",
            headers: {},
            config: {} as never,
            data: "<Error><Code>ExpiredToken</Code><Message>Request has expired</Message></Error>",
          });
        }
        return { status: 200, headers: { etag: '"etag-part-2"' } } as never;
      }
      return { status: 200, headers: { etag: '"etag-part-1"' } } as never;
    });

    const completed = await uploadAssetToB2(largeFile, "video");
    expect(completed.video_id).toBe("vid_p2");
    expect(part2Attempts).toBe(2);
    expect(postSpy).toHaveBeenCalledWith(
      "/api/uploads/multipart/complete",
      expect.objectContaining({
        parts: [
          { part_number: 1, etag: '"etag-part-1"' },
          { part_number: 2, etag: '"etag-part-2"' },
        ],
      }),
      expect.anything()
    );
  });

  it("distinguishes output upload stages and triggers retry cloud upload", async () => {
    const mockRetry = vi.fn().mockResolvedValue(undefined);
    useAppStore.getState().setSourceVideo({
      videoId: "vid_stage",
      objectKey: "uploads/vid_stage/original.mp4",
      filename: "clip.mp4",
      sizeBytes: 1024000,
      contentType: "video/mp4",
      previewUrl: "https://b2.example.com/orig.mp4",
      metadata: { width: 1280, height: 720, fps: 30, total_frames: 300, duration: 10 },
      isProcessed: false,
    });

    renderWithRouter("/editor", {
      editorHandlers: {
        onUploadVideo: vi.fn(),
        onUploadBgImage: vi.fn(),
        onProcessVideo: vi.fn(),
        onRetryProcessUpload: mockRetry,
        onDownloadProcessed: vi.fn(),
        onRefreshVideoUrls: vi.fn(),
      },
    });

    useAppStore.getState().setProcessingState({
      processingStatus: "processing",
      processingStage: "uploading",
      processingProgress: 92,
      processingMessage: "Uploading processed video to cloud storage...",
    });

    await waitFor(() => {
      expect(screen.getByText("Uploading processed video...")).toBeInTheDocument();
    });

    useAppStore.getState().setProcessingState({
      processingStatus: "processing",
      processingStage: "verifying",
      processingProgress: 98,
      processingMessage: "Verifying uploaded video in cloud storage...",
    });

    await waitFor(() => {
      expect(screen.getByText("Verifying cloud upload...")).toBeInTheDocument();
    });

    useAppStore.getState().setProcessingState({
      processingStatus: "failed",
      processingStage: "failed",
      processingUploadRetryable: true,
      processingError: "Timed out while uploading output video to Backblaze B2.",
    });

    await waitFor(() => {
      expect(screen.getByText(GENERIC_ERROR_MESSAGE)).toBeInTheDocument();
      expect(screen.getByText("Retry Upload")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("Retry Upload"));
    expect(mockRetry).toHaveBeenCalledTimes(1);
  });

  it("supports mixed-media image/video search, sequence ordering, intro/outro cards, and rendering", async () => {
    const onSearchManual = vi.fn().mockResolvedValue(undefined);
    const onComposeMixedMedia = vi.fn().mockResolvedValue(undefined);

    useAppStore.getState().setBrollTargetVideo({
      videoId: "vid_mm",
      objectKey: "uploads/vid_mm/original.mp4",
      filename: "ai_intro.mp4",
      sizeBytes: 2048,
      contentType: "video/mp4",
      previewUrl: "https://b2.example.com/ai_intro.mp4",
      metadata: { width: 1280, height: 720, fps: 30, total_frames: 300, duration: 10 },
      isProcessed: false,
    });

    useAppStore.getState().setManualState("Artificial Intelligence", [
      {
        id: 801,
        media_type: "image",
        tags: "neural network, ai",
        duration: 4,
        duration_formatted: "Image",
        width: 1920,
        height: 1080,
        resolution: "1920×1080",
        orientation: "landscape",
        thumbnail_url: "https://cdn.pixabay.com/ai_thumb.jpg",
        preview_url: "https://cdn.pixabay.com/ai_web.jpg",
        download_url: "https://cdn.pixabay.com/ai_large.jpg",
        page_url: "https://pixabay.com/photos/801/",
        user: "ai_artist",
        provider: "pixabay",
        attribution: "Pixabay • ai_artist",
        keyword: "Artificial Intelligence",
        source_type: "manual",
      },
      {
        id: 802,
        media_type: "video",
        tags: "robot, lab",
        duration: 6,
        duration_formatted: "00:06",
        width: 1920,
        height: 1080,
        resolution: "1920×1080",
        orientation: "landscape",
        thumbnail_url: "https://cdn.pixabay.com/robot_thumb.jpg",
        preview_url: "https://cdn.pixabay.com/robot.mp4",
        download_url: "https://cdn.pixabay.com/robot_hd.mp4",
        page_url: "https://pixabay.com/videos/802/",
        user: "robo_cam",
        provider: "pixabay",
        attribution: "Pixabay • robo_cam",
        keyword: "Robotics",
        source_type: "manual",
      },
    ]);

    render(
      <MemoryRouter initialEntries={["/broll"]}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route
              path="/broll"
              element={
                <BrollPage
                  handlers={{
                    onUploadBrollVideo: vi.fn(),
                    onTranscribe: vi.fn(),
                    onGenerateKeywords: vi.fn(),
                    onSearchSuggested: vi.fn(),
                    onSearchManual,
                    onSyncPlacements: vi.fn(),
                    onComposeBroll: vi.fn(),
                    onComposeMixedMedia,
                    onRefreshBrollVideoUrl: vi.fn(),
                  }}
                />
              }
            />
          </Route>
        </Routes>
      </MemoryRouter>
    );

    // Switch media filter to Images, submit manual search, then switch back to All media
    fireEvent.click(screen.getByRole("button", { name: "Images" }));
    expect(useAppStore.getState().mediaFilter).toBe("image");

    const searchInput = screen.getByLabelText("Manual stock footage search query");
    fireEvent.change(searchInput, { target: { value: "Robotics" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(onSearchManual).toHaveBeenCalledWith("Robotics"));
    fireEvent.click(screen.getByRole("button", { name: "All media" }));
    expect(useAppStore.getState().mediaFilter).toBe("all");

    // Add both stock image and stock video to Mixed-Media Sequence
    const seqButtons = screen.getAllByTitle("Add to Mixed-Media Sequence");
    fireEvent.click(seqButtons[0]); // Adds original + stock image
    fireEvent.click(seqButtons[1]); // Adds stock video

    expect(useAppStore.getState().timelineSegments.map((s) => s.segment_type)).toEqual([
      "original_video",
      "stock_image",
      "stock_video",
    ]);

    // Move stock video (index 2) up between original_video and stock_image
    fireEvent.click(screen.getByLabelText("Move segment 3 up"));
    expect(useAppStore.getState().timelineSegments.map((s) => s.segment_type)).toEqual([
      "original_video",
      "stock_video",
      "stock_image",
    ]);

    // Edit segment duration & remove a segment
    const firstSegId = useAppStore.getState().timelineSegments[0].segment_id;
    fireEvent.change(screen.getByLabelText(`Duration for segment ${firstSegId}`), {
      target: { value: "6" },
    });
    expect(useAppStore.getState().timelineSegments[0].duration).toBe(6);

    // Configure Intro Card using stock image & enable Thank-You Outro Card
    fireEvent.click(screen.getByRole("button", { name: "Use as Intro" }));
    fireEvent.change(screen.getByLabelText("Intro title"), {
      target: { value: "Introduction to Artificial Intelligence" },
    });
    fireEvent.click(screen.getByLabelText("Enable Thank-You Card (Outro)"));
    fireEvent.change(screen.getByLabelText("Outro title"), {
      target: { value: "Thank You for Watching" },
    });

    expect(useAppStore.getState().introConfig.enabled).toBe(true);
    expect(useAppStore.getState().outroConfig.enabled).toBe(true);

    // Trigger Generate Final Video
    const genBtn = screen.getByRole("button", { name: /Generate Final Video/i });
    expect(genBtn).not.toBeDisabled();
    fireEvent.click(genBtn);
    expect(onComposeMixedMedia).toHaveBeenCalledTimes(1);

    // Remove one segment
    fireEvent.click(screen.getByLabelText("Remove segment 3"));
    expect(useAppStore.getState().timelineSegments).toHaveLength(2);
  });

  it("enforces Process Video button lifecycle across upload, processing, completion, failure, and settings change", async () => {
    renderWithRouter("/editor");

    // 1. No video uploaded -> disabled + prompt
    expect(screen.getByText("Upload a video to get started.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Process Video/i })).toBeDisabled();

    // 2. Upload in progress -> disabled
    useAppStore.getState().setUploadProgress(35, "Uploading part 1/2...");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Uploading Video/i })).toBeDisabled();
    });

    // 3. Upload completed -> enabled
    useAppStore.getState().setUploadProgress(null, null);
    useAppStore.getState().setSourceVideo({
      videoId: "vid_life",
      objectKey: "uploads/vid_life/original.mp4",
      filename: "life.mp4",
      sizeBytes: 1024000,
      contentType: "video/mp4",
      previewUrl: "https://b2.example.com/life.mp4",
      metadata: { width: 1280, height: 720, fps: 30, total_frames: 300, duration: 10 },
      isProcessed: false,
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Process Video/i })).not.toBeDisabled();
    });

    // 4. Processing in progress -> disabled
    useAppStore.getState().setProcessingState({
      processingStatus: "processing",
      processingProgress: 50,
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Processing\.\.\./i })).toBeDisabled();
    });

    // 5. Processing completed -> disabled
    useAppStore.getState().setProcessingState({
      processingStatus: "completed",
      processingProgress: 100,
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Processed/i })).toBeDisabled();
    });

    // 6. Changing settings invalidates completed state and allows reprocessing without deleting source
    useAppStore.getState().setBlurLevel("strong");
    await waitFor(() => {
      expect(screen.getByText("Edit settings changed")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Process Video/i })).not.toBeDisabled();
    });
    expect(useAppStore.getState().sourceVideo?.videoId).toBe("vid_life");

    // 7. Failed processing allows retry
    useAppStore.getState().setProcessingState({
      processingStatus: "failed",
      processingError: "Temporary decode error",
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Process Video/i })).not.toBeDisabled();
    });
  });

  it("supports Clear Video from sidebar and Preview page with confirmation, B2 deletion, and error preservation", async () => {
    const deleteSpy = vi.spyOn(videoService, "deleteStoredVideo").mockResolvedValue({
      video_id: "vid_src_clear",
      deleted: true,
      deleted_keys: ["uploads/vid_src_clear/original.mp4", "processed/job_1/output.mp4"],
      failed_keys: [],
      message: "Video and associated cloud storage files deleted successfully.",
    });

    useAppStore.getState().setSourceVideo({
      videoId: "vid_src_clear",
      objectKey: "uploads/vid_src_clear/original.mp4",
      filename: "clear_me.mp4",
      sizeBytes: 1024000,
      contentType: "video/mp4",
      previewUrl: "https://b2.example.com/orig.mp4",
      metadata: { width: 1280, height: 720, fps: 30, total_frames: 300, duration: 10 },
      isProcessed: false,
    });
    useAppStore.getState().setProcessingState({
      processingStatus: "completed",
      processingProgress: 100,
    });
    useAppStore.getState().setProcessedVideo({
      videoId: "vid_out_clear",
      objectKey: "processed/job_1/output.mp4",
      filename: "processed_clear_me.mp4",
      downloadFilename: "processed_clear_me.mp4",
      sizeBytes: 2048000,
      contentType: "video/mp4",
      previewUrl: "https://b2.example.com/out.mp4",
      metadata: { width: 1280, height: 720, fps: 30, total_frames: 300, duration: 10 },
      isProcessed: true,
      sourceVideoId: "vid_src_clear",
    });

    renderWithRouter("/preview");

    // Click sidebar Clear Video -> Cancel preserves state and skips API delete
    const clearButtons = screen.getAllByRole("button", { name: "Clear Video" });
    expect(clearButtons.length).toBeGreaterThanOrEqual(2); // Sidebar + Preview page
    fireEvent.click(clearButtons[0]);
    expect(screen.getByText("Clear Current Video?")).toBeInTheDocument();
    expect(
      screen.getByText(
        "This will permanently delete the original video, processed output, and associated files from cloud storage. This action cannot be undone."
      )
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(useAppStore.getState().sourceVideo?.videoId).toBe("vid_src_clear");

    // Trigger from Preview page Clear Video button and fail first -> state preserved with generic message
    deleteSpy.mockRejectedValueOnce(new Error("B2 network timeout"));
    fireEvent.click(screen.getAllByRole("button", { name: "Clear Video" })[1]);
    fireEvent.click(screen.getByRole("button", { name: "Delete Video" }));
    await waitFor(() => {
      expect(screen.getByText(GENERIC_ERROR_MESSAGE)).toBeInTheDocument();
      expect(screen.queryByText(/B2 network timeout/i)).not.toBeInTheDocument();
    });
    expect(useAppStore.getState().sourceVideo?.videoId).toBe("vid_src_clear");
    expect(useAppStore.getState().processedVideo?.videoId).toBe("vid_out_clear");

    // Retry with deferred promise to verify loading states & duplicate prevention on both buttons
    deleteSpy.mockClear();
    let resolveDelete!: (val: { video_id: string; deleted: boolean; message: string }) => void;
    deleteSpy.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveDelete = resolve;
        })
    );
    const deleteConfirmBtn = screen.getByRole("button", { name: "Delete Video" });
    fireEvent.click(deleteConfirmBtn);
    fireEvent.click(deleteConfirmBtn); // Duplicate click ignored

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledTimes(1);
      expect(screen.getAllByText("Deleting...").length).toBeGreaterThanOrEqual(2);
    });
    for (const btn of screen.getAllByRole("button", { name: "Clear Video" })) {
      expect(btn).toBeDisabled();
    }

    resolveDelete({
      video_id: "vid_src_clear",
      deleted: true,
      message: "Video and associated cloud storage files deleted successfully.",
    });

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith("vid_src_clear", null);
      expect(screen.getByText("Video and associated files deleted successfully.")).toBeInTheDocument();
    });
    expect(useAppStore.getState().sourceVideo).toBeNull();
    expect(useAppStore.getState().processedVideo).toBeNull();
    expect(screen.getByText("No Processed Video Available")).toBeInTheDocument();

    // Navigate back to Editor and verify empty state allows uploading a fresh video
    const onUploadNew = vi.fn().mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole("button", { name: "Open Video Editor" }));
    expect(useAppStore.getState().videoDeleting).toBe(false);
    expect(onUploadNew).not.toHaveBeenCalled();
  });

  it("allows uploading a fresh video on Editor immediately after Clear Video reset", async () => {
    const deleteSpy = vi.spyOn(videoService, "deleteStoredVideo").mockResolvedValue({
      video_id: "vid_reupload",
      deleted: true,
      message: "Deleted",
    });
    const mockUpload = vi.fn().mockResolvedValue(undefined);

    useAppStore.getState().setSourceVideo({
      videoId: "vid_reupload",
      objectKey: "uploads/vid_reupload/original.mp4",
      filename: "first.mp4",
      sizeBytes: 1024,
      contentType: "video/mp4",
      previewUrl: "https://b2.example.com/first.mp4",
      metadata: { width: 1280, height: 720, fps: 30, total_frames: 300, duration: 10 },
      isProcessed: false,
    });

    const { container } = renderWithRouter("/editor", {
      editorHandlers: {
        onUploadVideo: mockUpload,
        onUploadBgImage: vi.fn(),
        onProcessVideo: vi.fn(),
        onDownloadProcessed: vi.fn(),
        onRefreshVideoUrls: vi.fn(),
      },
    });

    // Clear Video button appears in Video Editor sidebar (and Editor action bar)
    const clearBtns = screen.getAllByRole("button", { name: "Clear Video" });
    expect(clearBtns.length).toBeGreaterThanOrEqual(1);
    fireEvent.click(clearBtns[0]);
    expect(screen.getByText("Clear Current Video?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete Video" }));

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith("vid_reupload", null);
      expect(screen.getByText("Upload a video to get started.")).toBeInTheDocument();
    });

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const nextFile = new File(["new-video"], "second.mp4", { type: "video/mp4" });
    fireEvent.change(fileInput, { target: { files: [nextFile] } });
    await waitFor(() => expect(mockUpload).toHaveBeenCalledWith(nextFile));
  });

  it("renders Preview Compare split mode, Original/Processed tabs, and highlights clickable transcript keywords in AI B-roll", async () => {
    const onSearchManual = vi.fn().mockResolvedValue(undefined);
    useAppStore.getState().setSourceVideo({
      videoId: "vid_cmp_orig",
      objectKey: "uploads/vid_cmp_orig/original.mp4",
      filename: "pour-over.mp4",
      sizeBytes: 1024000,
      contentType: "video/mp4",
      previewUrl: "https://b2.example.com/orig.mp4",
      metadata: { width: 1920, height: 1080, fps: 30, total_frames: 600, duration: 20 },
      isProcessed: false,
    });
    useAppStore.getState().setProcessedVideo({
      videoId: "vid_cmp_proc",
      objectKey: "processed/job_cmp/output.mp4",
      filename: "processed_pour-over.mp4",
      downloadFilename: "processed_pour-over.mp4",
      sizeBytes: 2048000,
      contentType: "video/mp4",
      previewUrl: "https://b2.example.com/proc.mp4",
      metadata: { width: 1920, height: 1080, fps: 30, total_frames: 600, duration: 20 },
      isProcessed: true,
      sourceVideoId: "vid_cmp_orig",
    });

    renderWithRouter("/preview");
    expect(screen.getByText("PREVIEW · FINAL CUT")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Compare" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Processed" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Original" })).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: "Comparison split position" })).toBeInTheDocument();

    // Switch to AI B-roll and test clickable transcript keyword search
    useAppStore.getState().setBrollTranscriptionState({
      transcript: [{ start: 14, end: 24, text: "Start with beans from a small roastery." }],
    });
    useAppStore.getState().setKeywordsState(["roastery"]);

    render(
      <MemoryRouter initialEntries={["/broll"]}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route
              path="/broll"
              element={
                <BrollPage
                  handlers={{
                    onUploadBrollVideo: vi.fn(),
                    onTranscribe: vi.fn(),
                    onGenerateKeywords: vi.fn(),
                    onSearchSuggested: vi.fn(),
                    onSearchManual,
                    onSyncPlacements: vi.fn(),
                    onComposeBroll: vi.fn(),
                    onRefreshBrollVideoUrl: vi.fn(),
                  }}
                />
              }
            />
          </Route>
        </Routes>
      </MemoryRouter>
    );

    const keywordBtn = screen.getByTitle('Search stock media for "roastery"');
    fireEvent.click(keywordBtn);
    await waitFor(() => expect(onSearchManual).toHaveBeenCalledWith("roastery"));
  });

  it("renders official AIdeo brand logo variants and permanently open sidebar across routes", () => {
    const { container, rerender } = render(<AideoLogo variant="full" size="md" />);
    expect(screen.getByText("AI")).toBeInTheDocument();
    expect(screen.getByText("deo")).toBeInTheDocument();
    expect(container.querySelector("svg path")).toBeTruthy();

    rerender(<AideoLogo variant="symbol" size="md" />);
    expect(screen.queryByText("AI")).not.toBeInTheDocument();
    expect(screen.queryByText("deo")).not.toBeInTheDocument();
    expect(container.querySelector("svg path")).toBeTruthy();

    render(
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/" element={<div>Home</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    );

    const sidebar = screen.getByRole("complementary", { name: "Sidebar" });
    expect(sidebar).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Collapse sidebar|Expand sidebar|Toggle navigation|Close/i })
    ).not.toBeInTheDocument();
    const navLinks = Array.from(sidebar.querySelectorAll("nav a")).map((el) =>
      el.textContent?.trim()
    );
    expect(navLinks).toEqual(["Dashboard", "Video Editor", "AI B-roll", "Preview", "About"]);
  });

  it("renders About page content cleanly without exposing technical details and blocks removed Settings route", () => {
    const view = renderWithRouter("/about");

    expect(screen.getByText("Make every frame count.")).toBeInTheDocument();
    expect(screen.getByText("Background Editing")).toBeInTheDocument();
    expect(screen.getByText("AI-Powered B-roll")).toBeInTheDocument();
    expect(screen.getByText("Mixed-Media Editing")).toBeInTheDocument();
    expect(screen.getByText("Final Preview")).toBeInTheDocument();
    expect(screen.getByText("Upload your video.")).toBeInTheDocument();
    expect(screen.getByText("Edit the background.")).toBeInTheDocument();
    expect(screen.getByText("Enrich your video with B-roll and images.")).toBeInTheDocument();
    expect(screen.getByText("Preview and download the final cut.")).toBeInTheDocument();
    expect(screen.getByText(/Your story\. Your vision\./i)).toBeInTheDocument();

    const fullText = view.container.textContent || "";
    expect(fullText).not.toMatch(/Backblaze|B2_|GROQ|PIXABAY|VITE_API_BASE_URL|FastAPI/i);

    view.unmount();

    // Direct navigation to removed /settings route lands on NotFoundPage cleanly
    renderWithRouter("/settings");
    expect(screen.getByText("Page Not Found")).toBeInTheDocument();
  });

  it("standardizes user-facing error messages across API failures, sanitization, and workflow UI", async () => {
    const rawAxiosErr = new axios.AxiosError("Request failed with status code 500", "ERR_BAD_RESPONSE", undefined, undefined, {
      status: 500,
      statusText: "Internal Server Error",
      headers: {},
      config: {} as never,
      data: { detail: "Traceback (most recent call last): psycopg2.OperationalError at 10.0.0.5" },
    });

    const userMsg = extractApiErrorMessage(rawAxiosErr, "Fallback ignored");
    expect(userMsg).toBe(GENERIC_ERROR_MESSAGE);
    expect(userMsg).not.toMatch(/psycopg2|Traceback|500|10\.0\.0\.5/i);

    const sanitized = sanitizeDiagnosticString(
      "PUT https://s3.us-west-004.backblazeb2.com/bucket/clip.mp4?X-Amz-Signature=secret123 failed with Bearer tok_abc123 and gsk_mysecretkey99"
    );
    expect(sanitized).not.toContain("secret123");
    expect(sanitized).not.toContain("tok_abc123");
    expect(sanitized).not.toContain("gsk_mysecretkey99");
    expect(sanitized).toContain("[redacted]");

    // Verify UI pages show standardized generic error while keeping failure state intact
    const mockFailUpload = vi.fn().mockRejectedValue(new Error("S3 PutObject AccessDenied"));
    const mockFailDownload = vi.fn().mockRejectedValue(new Error("Internal download timeout"));
    const { container, unmount } = renderWithRouter("/editor", {
      editorHandlers: {
        onUploadVideo: mockFailUpload,
        onUploadBgImage: vi.fn(),
        onProcessVideo: vi.fn(),
        onDownloadProcessed: mockFailDownload,
        onRefreshVideoUrls: vi.fn(),
      },
    });

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: { files: [new File(["data"], "sample.mp4", { type: "video/mp4" })] },
    });

    await waitFor(() => {
      expect(screen.getByText(GENERIC_ERROR_MESSAGE)).toBeInTheDocument();
      expect(screen.queryByText(/AccessDenied/i)).not.toBeInTheDocument();
    });
    expect(useAppStore.getState().sourceVideo).toBeNull();

    unmount();

    // Verify AI B-roll error banners hide raw provider errors
    useAppStore.getState().setBrollTranscriptionState({
      brollTranscriptionStatus: "failed",
      brollTranscriptionError: "Groq Whisper rate limit exceeded (429)",
    });
    useAppStore.getState().setKeywordsState(null, "Groq LLM API key missing");
    useAppStore.getState().setSuggestedState(null, "Pixabay HTTP 429 Too Many Requests");
    useAppStore.getState().setBrollComposeState({
      brollComposeStatus: "failed",
      brollComposeError: "ffmpeg exited with signal 11",
    });

    renderWithRouter("/broll");
    const banners = screen.getAllByText(GENERIC_ERROR_MESSAGE);
    expect(banners.length).toBeGreaterThanOrEqual(4);
    expect(document.body.textContent).not.toMatch(/Groq Whisper|Pixabay HTTP 429|signal 11/i);
  });

  it("renders Light, Medium, Strong blur buttons without range slider and invalidates completed state cleanly", async () => {
    useAppStore.getState().setSourceVideo({
      videoId: "vid_blur_ui",
      objectKey: "uploads/vid_blur_ui/original.mp4",
      filename: "blur_ui.mp4",
      sizeBytes: 512000,
      contentType: "video/mp4",
      previewUrl: "https://b2.example.com/blur_ui.mp4",
      metadata: { width: 1280, height: 720, fps: 30, total_frames: 150, duration: 5 },
      isProcessed: false,
    });
    useAppStore.getState().setEffect("blur");
    useAppStore.getState().setBlurLevel("medium");

    renderWithRouter("/editor");

    expect(screen.queryByRole("slider", { name: "Blur Strength" })).toBeNull();
    expect(screen.queryByText("55%")).not.toBeInTheDocument();

    const lightBtn = screen.getByRole("button", { name: "Light" });
    const mediumBtn = screen.getByRole("button", { name: "Medium" });
    const strongBtn = screen.getByRole("button", { name: "Strong" });

    expect(mediumBtn).toHaveAttribute("aria-pressed", "true");
    expect(lightBtn).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(lightBtn);
    expect(useAppStore.getState().blurLevel).toBe("light");
    expect(lightBtn).toHaveAttribute("aria-pressed", "true");

    // Completed video invalidated when switching to Strong, while keeping source video intact
    useAppStore.getState().setProcessedVideo({
      videoId: "vid_blur_out",
      objectKey: "processed/job_1/output.mp4",
      filename: "processed_blur_ui.mp4",
      sizeBytes: 256000,
      contentType: "video/mp4",
      previewUrl: "https://b2.example.com/out.mp4",
      metadata: null,
      isProcessed: true,
    });
    useAppStore.getState().setProcessingState({ processingStatus: "completed", processingProgress: 100 });

    fireEvent.click(strongBtn);
    await waitFor(() => {
      expect(useAppStore.getState().blurLevel).toBe("strong");
      expect(useAppStore.getState().processingStatus).toBe("idle");
      expect(useAppStore.getState().processedVideo).toBeNull();
      expect(useAppStore.getState().sourceVideo?.videoId).toBe("vid_blur_ui");
      expect(screen.getByRole("button", { name: /Process Video/i })).not.toBeDisabled();
    });
  });

  it("handles offline detection, automatic reconnect recovery without duplicate submission, and retry from source", async () => {
    const statusSpy = vi
      .spyOn(processingService, "getProcessingStatus")
      .mockResolvedValue({
        job_id: "job_net_1",
        job_type: "video_effect",
        status: "completed",
        stage: "completed",
        progress: 100,
        message: "Video processing completed successfully.",
        video_id: "vid_net_src",
        output_video_id: "vid_net_out",
        error: null,
        created_at: "2026-12-16T10:00:00Z",
        updated_at: "2026-12-16T10:00:10Z",
      });
    const detailSpy = vi
      .spyOn(videoService, "getVideoDetail")
      .mockResolvedValue({
        video_id: "vid_net_out",
        filename: "processed_net.mp4",
        download_filename: "processed_net.mp4",
        content_type: "video/mp4",
        size_bytes: 204800,
        storage_prefix: "processed/",
        is_processed: true,
        source_video_id: "vid_net_src",
        effect_applied: "blur",
        metadata: { width: 1280, height: 720, fps: 30, total_frames: 150, duration: 5 },
        preview_url: "https://b2.example.com/processed_net.mp4",
        expires_in_seconds: 900,
        created_at: "2026-12-16T10:00:10Z",
      });
    const startSpy = vi.spyOn(processingService, "startVideoProcessing");

    useAppStore.getState().setSourceVideo({
      videoId: "vid_net_src",
      objectKey: "uploads/vid_net_src/original.mp4",
      filename: "net.mp4",
      sizeBytes: 512000,
      contentType: "video/mp4",
      previewUrl: "https://b2.example.com/net.mp4",
      metadata: null,
      isProcessed: false,
    });
    useAppStore.getState().setProcessingState({
      processingJobId: "job_net_1",
      processingStatus: "processing",
      processingProgress: 45,
      processingMessage: "Processing video frames...",
    });

    function ConnectedEditorHarness() {
      const handlers = useEditorWorkflow();
      return <EditorPage handlers={handlers} />;
    }

    render(
      <MemoryRouter initialEntries={["/editor"]}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/editor" element={<ConnectedEditorHarness />} />
          </Route>
        </Routes>
      </MemoryRouter>
    );

    // Offline event pauses gracefully without marking failed
    fireEvent(window, new Event("offline"));
    await waitFor(() => {
      expect(screen.getByText(/Connection lost/i)).toBeInTheDocument();
      expect(useAppStore.getState().isOnline).toBe(false);
    });

    // Online event triggers automatic status recovery and retrieves completed output without duplicate /start
    fireEvent(window, new Event("online"));
    await waitFor(() => {
      expect(statusSpy).toHaveBeenCalledWith("job_net_1");
      expect(detailSpy).toHaveBeenCalledWith("vid_net_out");
      expect(useAppStore.getState().processedVideo?.videoId).toBe("vid_net_out");
      expect(useAppStore.getState().processingStatus).toBe("completed");
    });
    expect(startSpy).not.toHaveBeenCalled();

    // Interrupted job shows explicit restart notice & Retry Processing restarts safely
    const retrySpy = vi.spyOn(processingService, "retryProcessingFromSource").mockResolvedValue({
      job_id: "job_net_retry",
      job_type: "video_effect",
      status: "completed",
      stage: "completed",
      progress: 100,
      message: "Completed",
      video_id: "vid_net_src",
      output_video_id: "vid_net_out",
      error: null,
      created_at: "2026-12-16T10:01:00Z",
      updated_at: "2026-12-16T10:01:10Z",
    });

    useAppStore.getState().setProcessingState({
      processingJobId: "job_net_1",
      processingStatus: "failed",
      processingStage: "interrupted",
      processingInterrupted: true,
      processingCanRetryFromSource: true,
    });

    const retryBtn = await screen.findByRole("button", { name: /Retry Processing/i });
    fireEvent.click(retryBtn);
    await waitFor(() => {
      expect(retrySpy).toHaveBeenCalledWith("job_net_1");
    });
  });

  it("supports About page Reset Workspace tooltip, RESET confirmation, failure handling, and full reset", async () => {
    useAppStore.getState().setSourceVideo({
      videoId: "vid_ws_reset",
      objectKey: "uploads/vid_ws_reset/original.mp4",
      filename: "ws.mp4",
      sizeBytes: 1024,
      contentType: "video/mp4",
      previewUrl: "https://b2.example.com/ws.mp4",
      metadata: null,
      isProcessed: false,
    });
    expect(window.localStorage.getItem(WORKSPACE_STORAGE_KEY)).not.toBeNull();

    const resetSpy = vi
      .spyOn(videoService, "resetCloudWorkspace")
      .mockRejectedValueOnce(new Error("Partial cloud failure"))
      .mockResolvedValueOnce({
        reset: true,
        deleted_keys: ["uploads/vid_ws_reset/original.mp4"],
        deleted_count: 1,
        failed_keys: [],
        aborted_multipart_count: 0,
        cleaned_job_count: 1,
        cleaned_video_count: 1,
        message: "Workspace and all cloud storage data have been permanently deleted.",
      });

    renderWithRouter("/about");

    const resetBtn = screen.getByRole("button", { name: /Reset Workspace/i });
    fireEvent.mouseEnter(resetBtn.parentElement!);
    expect(
      screen.getByRole("tooltip")
    ).toHaveTextContent(
      "Warning: This action permanently deletes your stored videos, processing jobs, generated outputs, and workspace data. All processing will be lost, and you will need to start again from the beginning."
    );

    fireEvent.click(resetBtn);
    expect(screen.getByText("Reset Entire Workspace?")).toBeInTheDocument();

    const confirmBtn = screen.getByRole("button", { name: /Reset Everything/i });
    expect(confirmBtn).toBeDisabled();

    const confirmInput = screen.getByPlaceholderText("RESET");
    fireEvent.change(confirmInput, { target: { value: "RESET" } });
    expect(confirmBtn).not.toBeDisabled();

    // First attempt fails -> keeps dialog open and preserves workspace state for safe retry
    fireEvent.click(confirmBtn);
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/incomplete|try again/i);
    });
    expect(useAppStore.getState().sourceVideo?.videoId).toBe("vid_ws_reset");

    // Second attempt succeeds -> closes dialog, clears store + localStorage, shows success banner
    fireEvent.click(screen.getByRole("button", { name: /Reset Everything/i }));
    await waitFor(() => {
      expect(resetSpy).toHaveBeenCalledTimes(2);
      expect(screen.queryByText("Reset Entire Workspace?")).not.toBeInTheDocument();
      expect(useAppStore.getState().sourceVideo).toBeNull();
      expect(window.localStorage.getItem(WORKSPACE_STORAGE_KEY)).toBeNull();
      expect(screen.getByText(/Workspace reset completed/i)).toBeInTheDocument();
    });
  });

  it("recovers VideoPlayer preview from MediaError via bounded /stream fallback and Refresh Stream URL", async () => {
    const onRefresh = vi.fn().mockResolvedValue(undefined);
    const { container } = render(
      <VideoPlayer
        src="https://b2.example.com/processed.mp4"
        videoId="vid_stream_ui"
        badgeLabel="PROCESSED"
        onRefreshUrl={onRefresh}
      />
    );

    const video1 = container.querySelector("video") as HTMLVideoElement;
    expect(video1?.getAttribute("src")).toBe("https://b2.example.com/processed.mp4");

    // Step 1: external B2 stream fails -> switches cleanly to backend Range /stream without triggering reprocessing
    Object.defineProperty(video1, "error", { value: { code: 4 }, configurable: true });
    fireEvent.error(video1);

    await waitFor(() => {
      const switched = container.querySelector("video") as HTMLVideoElement;
      expect(switched?.getAttribute("src")).toContain("/api/videos/vid_stream_ui/stream");
    });
    expect(onRefresh).not.toHaveBeenCalled();

    // Step 2: if /stream fails once, bounded auto-refresh runs once and stops on further errors (no infinite loop)
    const video2 = container.querySelector("video") as HTMLVideoElement;
    Object.defineProperty(video2, "error", { value: { code: 2 }, configurable: true });
    fireEvent.error(video2);

    await waitFor(() => {
      expect(onRefresh).toHaveBeenCalledTimes(1);
    });

    const video3 = container.querySelector("video") as HTMLVideoElement;
    Object.defineProperty(video3, "error", { value: { code: 2 }, configurable: true });
    fireEvent.error(video3);

    await waitFor(() => {
      expect(screen.getByText(/Network interruption prevented video streaming/i)).toBeInTheDocument();
    });

    const refreshBtn = screen.getByRole("button", { name: /Refresh Stream URL/i });
    fireEvent.click(refreshBtn);
    await waitFor(() => {
      expect(onRefresh).toHaveBeenCalledTimes(2);
      const recovered = container.querySelector("video") as HTMLVideoElement;
      expect(recovered?.getAttribute("src")).toContain("/api/videos/vid_stream_ui/stream?t=");
    });
  });

  it("handles downloadVideoAsset fallback to /download/file when direct B2 URL fails HEAD and throws if both fail", async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 403 } as Response)
      .mockResolvedValueOnce({ ok: true, status: 200 } as Response);
    vi.stubGlobal("fetch", fetchSpy);

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const origApiBase = import.meta.env.VITE_API_BASE_URL;
    import.meta.env.VITE_API_BASE_URL = "http://localhost:8000";

    try {
      await videoService.downloadVideoAsset({
        video_id: "vid_dl_fb",
        download_url: "https://b2.example.com/signed.mp4",
        download_path: "/api/videos/vid_dl_fb/download/file",
        filename: "processed_demo.mp4",
        content_type: "video/mp4",
        expires_in_seconds: 900,
      });
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(fetchSpy.mock.calls[1]?.[0]).toBe("http://localhost:8000/api/videos/vid_dl_fb/download/file");

      fetchSpy.mockResolvedValue({ ok: false, status: 404 } as Response);
      await expect(
        videoService.downloadVideoAsset({
          video_id: "vid_dl_fb",
          download_url: "https://b2.example.com/signed.mp4",
          download_path: "/api/videos/vid_dl_fb/download/file",
          filename: "processed_demo.mp4",
          content_type: "video/mp4",
          expires_in_seconds: 900,
        })
      ).rejects.toThrow(/unavailable for download/i);
    } finally {
      import.meta.env.VITE_API_BASE_URL = origApiBase;
      vi.unstubAllGlobals();
    }
  });
});
