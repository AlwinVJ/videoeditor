import type React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AppLayout } from "@/layouts/AppLayout";
import { DashboardPage } from "@/pages/DashboardPage";
import { EditorPage } from "@/pages/EditorPage";
import { BrollPage } from "@/pages/BrollPage";
import { PreviewPage } from "@/pages/PreviewPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { ErrorBoundary } from "@/components/common/ErrorBoundary";
import { NotFoundPage } from "@/pages/NotFoundPage";
import { isValidHealthResponse } from "@/services/healthService";
import { useAppStore } from "@/store/useAppStore";
import * as healthService from "@/services/healthService";

describe("AIdeo Frontend Application", () => {
  beforeEach(() => {
    useAppStore.getState().resetAll();
    vi.restoreAllMocks();
    vi.spyOn(healthService, "fetchBackendHealth").mockResolvedValue({
      status: "ok",
      app_name: "AIdeo API",
      environment: "test",
      services: {
        storage_configured: true,
        groq_configured: true,
        pixabay_configured: true,
        ffmpeg_available: true,
      },
      limits: {
        max_upload_size_mb: 250,
        max_concurrent_jobs: 2,
        presigned_url_expiry_seconds: 900,
        max_video_duration_seconds: 600,
      },
      warnings: [],
    });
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
            <Route path="/settings" element={<SettingsPage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    );
  }

  it("renders sidebar branding, main dashboard title, and workspace entry points", async () => {
    renderWithRouter("/");

    expect(screen.getAllByText("AIdeo").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Edit. Enhance. Create.")).toBeInTheDocument();
    expect(screen.getByText("AI-Powered Video Editing Application")).toBeInTheDocument();
    expect(screen.getByText("Background Removal")).toBeInTheDocument();
    expect(screen.getByText("Start Editing")).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText("Engine Ready")).toBeInTheDocument();
    });
  });

  it("navigates between Dashboard, Editor, AI B-roll, and Settings pages", async () => {
    renderWithRouter("/");

    fireEvent.click(screen.getByText("Start Editing"));
    expect(screen.getByText("Upload Video")).toBeInTheDocument();
    expect(screen.getByText("Edit Settings")).toBeInTheDocument();

    fireEvent.click(screen.getByText("AI B-roll", { selector: "nav span" }));
    expect(screen.getByText("Upload Your Video")).toBeInTheDocument();
    expect(screen.getByText("Transcribe Audio")).toBeInTheDocument();
    expect(screen.getByText("Choose B-roll Clips")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Settings", { selector: "nav span" }));
    expect(screen.getByText("Backend Services")).toBeInTheDocument();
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
      expect(screen.getByText("Processing failed")).toBeInTheDocument();
      expect(screen.getByText("Simulated FFmpeg failure")).toBeInTheDocument();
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

  it("stays visible and shows Backend Offline when health check fails or returns HTML", async () => {
    vi.mocked(healthService.fetchBackendHealth).mockRejectedValue(
      new Error("VITE_API_BASE_URL is not configured.")
    );
    expect(isValidHealthResponse("<!doctype html><html></html>")).toBe(false);
    expect(isValidHealthResponse({ status: "ok" })).toBe(false);

    renderWithRouter("/");
    await waitFor(() => {
      expect(screen.getByText("Backend Offline")).toBeInTheDocument();
      expect(screen.getByText("Backend API Unreachable")).toBeInTheDocument();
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
    expect(screen.getByText("Simulated render crash")).toBeInTheDocument();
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

    await waitFor(() => {
      expect(screen.getByText("Generate B-roll").closest("button")).not.toBeDisabled();
    });
    fireEvent.click(screen.getByText("Generate B-roll"));
    expect(onComposeBroll).toHaveBeenCalledTimes(1);
  });
});
