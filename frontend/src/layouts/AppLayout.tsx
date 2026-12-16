import { useEffect, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useShallow } from "zustand/react/shallow";
import {
  Clapperboard,
  Film,
  Home,
  Info,
  Layers,
  PlaySquare,
  Trash2,
  X,
} from "lucide-react";
import { AideoLogo } from "@/components/common/AideoLogo";
import { Button } from "@/components/common/Button";
import { StatusBanner } from "@/components/common/Alert";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { ErrorBoundary } from "@/components/common/ErrorBoundary";
import { recoverWorkspaceJobsAndUrls, useClearVideoWorkspace } from "@/hooks/useWorkflowHandlers";
import {
  diagnoseBackendConnectionError,
  fetchBackendHealth,
  fetchLimitsConfig,
} from "@/services/healthService";
import { useAppStore } from "@/store/useAppStore";
import { cn } from "@/utils/cn";
import { formatDuration } from "@/utils/format";

const NAV_ITEMS = [
  { to: "/", label: "Dashboard", icon: Home },
  { to: "/editor", label: "Video Editor", icon: Clapperboard },
  { to: "/broll", label: "AI B-roll", icon: Layers },
  { to: "/preview", label: "Preview", icon: PlaySquare },
  { to: "/about", label: "About", icon: Info },
];

export function AppLayout() {
  const navigate = useNavigate();
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const { clearVideoWorkspace } = useClearVideoWorkspace();
  const {
    isOnline,
    connectionPaused,
    setNetworkState,
    setBackendHealth,
    setLimitsConfig,
    sourceVideo,
    processedVideo,
    brollTargetVideo,
    brollOutputVideo,
    uploadProgress,
    processingStatus,
    processingProgress,
    brollTranscriptionStatus,
    brollComposeStatus,
    videoDeleting,
    videoDeleteError,
    workspaceNotice,
    setVideoDeletingState,
    clearWorkspaceNotice,
  } = useAppStore(
    useShallow((s) => ({
      isOnline: s.isOnline,
      connectionPaused: s.connectionPaused,
      setNetworkState: s.setNetworkState,
      setBackendHealth: s.setBackendHealth,
      setLimitsConfig: s.setLimitsConfig,
      sourceVideo: s.sourceVideo,
      processedVideo: s.processedVideo,
      brollTargetVideo: s.brollTargetVideo,
      brollOutputVideo: s.brollOutputVideo,
      uploadProgress: s.uploadProgress,
      processingStatus: s.processingStatus,
      processingProgress: s.processingProgress,
      brollTranscriptionStatus: s.brollTranscriptionStatus,
      brollComposeStatus: s.brollComposeStatus,
      videoDeleting: s.videoDeleting,
      videoDeleteError: s.videoDeleteError,
      workspaceNotice: s.workspaceNotice,
      setVideoDeletingState: s.setVideoDeletingState,
      clearWorkspaceNotice: s.clearWorkspaceNotice,
    }))
  );

  useEffect(() => {
    let active = true;
    const run = async () => {
      try {
        const [healthRes, limitsRes] = await Promise.allSettled([
          fetchBackendHealth(false),
          fetchLimitsConfig(),
        ]);
        if (!active) return;
        if (healthRes.status === "fulfilled") {
          setBackendHealth(healthRes.value, null, null);
        } else {
          const diag = await diagnoseBackendConnectionError(healthRes.reason);
          if (active) {
            setBackendHealth(null, diag.message, diag.title);
          }
        }
        if (limitsRes.status === "fulfilled") {
          setLimitsConfig(limitsRes.value);
        }
      } catch {
        // Handled silently; UI renders standardized errors on active failures
      }
    };
    run();
    // Auto-resume any persisted in-flight jobs or refresh stale video URLs after reload
    const initState = useAppStore.getState();
    if (
      initState.processingJobId ||
      initState.brollTranscriptionJobId ||
      initState.brollComposeJobId ||
      initState.sourceVideo ||
      initState.processedVideo ||
      initState.brollTargetVideo ||
      initState.brollOutputVideo
    ) {
      void recoverWorkspaceJobsAndUrls(() => navigate("/preview"));
    }

    const handleOffline = () => {
      const s = useAppStore.getState();
      const hasActive =
        s.processingStatus === "queued" ||
        s.processingStatus === "processing" ||
        s.brollTranscriptionStatus === "queued" ||
        s.brollTranscriptionStatus === "processing" ||
        s.brollComposeStatus === "queued" ||
        s.brollComposeStatus === "processing";
      setNetworkState({ isOnline: false, connectionPaused: hasActive });
    };
    const handleOnline = () => {
      setNetworkState({ isOnline: true });
      void recoverWorkspaceJobsAndUrls(() => navigate("/preview"));
    };

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    return () => {
      active = false;
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
    };
  }, [navigate, setBackendHealth, setLimitsConfig, setNetworkState]);

  const isAnyProcessing =
    processingStatus === "processing" ||
    processingStatus === "queued" ||
    brollTranscriptionStatus === "processing" ||
    brollTranscriptionStatus === "queued" ||
    brollComposeStatus === "processing" ||
    brollComposeStatus === "queued";

  const activeWorkspaceVideo =
    brollOutputVideo ?? processedVideo ?? sourceVideo ?? brollTargetVideo;
  const displaySourceVideo = sourceVideo ?? brollTargetVideo ?? processedVideo ?? brollOutputVideo;
  const hasWorkspaceVideo = Boolean(activeWorkspaceVideo);
  const canClearWorkspace =
    hasWorkspaceVideo && !isAnyProcessing && uploadProgress === null && !videoDeleting;

  const workspaceStatusText = isAnyProcessing
    ? `PROCESSING ${processingProgress}%`
    : processedVideo || brollOutputVideo
      ? "READY"
      : uploadProgress !== null
        ? `UPLOADING ${uploadProgress}%`
        : "OPEN";

  const workspaceDuration = activeWorkspaceVideo?.metadata?.duration;

  const handleConfirmClearWorkspace = async () => {
    try {
      await clearVideoWorkspace();
      setClearConfirmOpen(false);
    } catch {
      // Failure surfaced inside ConfirmDialog via videoDeleteError
    }
  };

  const openClearModal = () => {
    setVideoDeletingState({ videoDeleteError: null });
    setClearConfirmOpen(true);
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#0B0908] text-[#F2EEE8] lg:flex-row">
      {/* Permanently Visible Sidebar (Responsive across desktop and mobile without collapse/close) */}
      <aside
        aria-label="Sidebar"
        className="w-full shrink-0 border-b border-[#211C18] bg-[#100E0C] lg:sticky lg:top-0 lg:h-screen lg:w-60 lg:border-b-0 lg:border-r"
      >
        <div className="flex h-full flex-col justify-between gap-3 px-4 py-3.5 lg:gap-0 lg:py-5">
          <div className="space-y-3 lg:space-y-7">
            {/* Official AIdeo Brand Lockup + Compact Mobile Clear Action */}
            <div className="flex items-center justify-between gap-2 px-1">
              <NavLink
                to="/"
                aria-label="AIdeo Home"
                className="flex items-center rounded-md px-1 focus:outline-none focus-visible:ring-1 focus-visible:ring-[#FF8847]"
              >
                <AideoLogo variant="full" size="md" />
              </NavLink>

              {hasWorkspaceVideo && activeWorkspaceVideo && (
                <Button
                  variant="danger"
                  size="sm"
                  className="rounded-lg lg:hidden"
                  disabled={!canClearWorkspace}
                  aria-label="Clear Video"
                  title={`Clear Video (${activeWorkspaceVideo.filename})`}
                  onClick={openClearModal}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{videoDeleting ? "Deleting..." : "Clear Video"}</span>
                </Button>
              )}
            </div>

            {/* Primary Navigation Links — Always Visible */}
            <nav
              aria-label="Primary navigation"
              className="flex flex-wrap gap-1.5 lg:flex-col lg:space-y-1 lg:gap-0"
            >
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === "/"}
                    className={({ isActive }) =>
                      cn(
                        "group flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs font-medium lg:gap-3 lg:px-3 lg:py-2.5 lg:text-sm",
                        isActive
                          ? "border-[#29231F] bg-[#1B1714] text-[#F2EEE8]"
                          : "border-transparent text-[#A49B91] hover:bg-[#161310] hover:text-[#F2EEE8]"
                      )
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <Icon
                          className={cn(
                            "h-3.5 w-3.5 shrink-0 lg:h-4 lg:w-4",
                            isActive
                              ? "text-[#FF8847]"
                              : "text-[#7D756C] group-hover:text-[#A49B91]"
                          )}
                        />
                        <span className="truncate">{item.label}</span>
                      </>
                    )}
                  </NavLink>
                );
              })}
            </nav>
          </div>

          {/* Bottom Workspace Indicator (Desktop Sidebar) */}
          {hasWorkspaceVideo && activeWorkspaceVideo && (
            <div className="hidden border-t border-[#211C18] pt-4 lg:block">
              <div className="space-y-2.5">
                <div className="flex items-center gap-2.5 px-1">
                  <div
                    title={activeWorkspaceVideo.filename}
                    className="relative h-8 w-11 shrink-0 overflow-hidden rounded border border-[#29231F] bg-[#181411]"
                  >
                    {displaySourceVideo?.previewUrl ? (
                      <video
                        src={displaySourceVideo.previewUrl}
                        muted
                        playsInline
                        preload="metadata"
                        className="h-full w-full object-cover opacity-85"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-[#7D756C]">
                        <Film className="h-3.5 w-3.5" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div
                      className="truncate text-xs font-medium text-[#F2EEE8]"
                      title={activeWorkspaceVideo.filename}
                    >
                      {activeWorkspaceVideo.filename.replace(/\.[^.]+$/, "")}
                    </div>
                    <div className="font-mono text-[10px] uppercase tracking-wider text-[#8C8277]">
                      {workspaceStatusText}
                      {typeof workspaceDuration === "number" && workspaceDuration > 0
                        ? ` · ${formatDuration(workspaceDuration)}`
                        : ""}
                    </div>
                  </div>
                </div>

                <Button
                  variant="danger"
                  size="sm"
                  className="w-full rounded-lg"
                  disabled={!canClearWorkspace}
                  aria-label="Clear Video"
                  title={`Clear Video (${activeWorkspaceVideo.filename})`}
                  onClick={openClearModal}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {videoDeleting ? "Deleting..." : "Clear Video"}
                </Button>
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Stage */}
      <div className="flex min-w-0 flex-1 flex-col">
        <main className="min-w-0 flex-1 px-5 py-6 sm:px-8 lg:px-10 lg:py-8">
          <div className="mx-auto max-w-[1280px] space-y-5">
            {(!isOnline || connectionPaused) && (
              <StatusBanner
                variant={!isOnline ? "error" : "processing"}
                title={
                  !isOnline
                    ? isAnyProcessing
                      ? "Connection lost — backend processing continues"
                      : "You are currently offline"
                    : "Reconnecting to processing job..."
                }
                description={
                  !isOnline
                    ? isAnyProcessing
                      ? "Your video stays queued/processing on the server. Status will sync automatically once internet connectivity returns."
                      : "Waiting for internet connectivity to resume."
                    : "Connectivity returned. Retrieving the latest processing status from the server."
                }
              />
            )}
            {workspaceNotice && (
              <div className="relative">
                <StatusBanner variant="success" title={workspaceNotice} />
                <button
                  type="button"
                  aria-label="Dismiss notification"
                  onClick={clearWorkspaceNotice}
                  className="absolute right-3 top-3 rounded p-1 text-[#A49B91] hover:text-[#F2EEE8]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
            <ErrorBoundary fallbackTitle="Workspace Rendering Error">
              <Outlet />
            </ErrorBoundary>
          </div>
        </main>
      </div>

      <ConfirmDialog
        open={clearConfirmOpen}
        confirming={videoDeleting}
        errorMessage={videoDeleteError}
        onCancel={() => {
          setVideoDeletingState({ videoDeleteError: null });
          setClearConfirmOpen(false);
        }}
        onConfirm={handleConfirmClearWorkspace}
      />
    </div>
  );
}
