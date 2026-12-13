import { useCallback, useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useShallow } from "zustand/react/shallow";
import {
  Clapperboard,
  Film,
  Home,
  Layers,
  Menu,
  Play,
  PlaySquare,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/common/Button";
import { StatusBanner } from "@/components/common/Alert";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { ErrorBoundary } from "@/components/common/ErrorBoundary";
import { useClearVideoWorkspace } from "@/hooks/useWorkflowHandlers";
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
];

export function AppLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [healthLoading, setHealthLoading] = useState(true);
  const location = useLocation();
  const { clearVideoWorkspace } = useClearVideoWorkspace();
  const {
    backendHealth,
    backendHealthError,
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
      backendHealth: s.backendHealth,
      backendHealthError: s.backendHealthError,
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
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen]);

  const checkHealth = useCallback(async () => {
    setHealthLoading(true);
    try {
      const [healthRes, limitsRes] = await Promise.allSettled([
        fetchBackendHealth(false),
        fetchLimitsConfig(),
      ]);
      if (healthRes.status === "fulfilled") {
        setBackendHealth(healthRes.value, null, null);
      } else {
        const diag = await diagnoseBackendConnectionError(healthRes.reason);
        setBackendHealth(null, diag.message, diag.title);
      }
      if (limitsRes.status === "fulfilled") {
        setLimitsConfig(limitsRes.value);
      }
    } finally {
      setHealthLoading(false);
    }
  }, [setBackendHealth, setLimitsConfig]);

  useEffect(() => {
    let active = true;
    const run = async () => {
      setHealthLoading(true);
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
      } finally {
        if (active) setHealthLoading(false);
      }
    };
    run();
    return () => {
      active = false;
    };
  }, [setBackendHealth, setLimitsConfig]);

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

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between px-4 py-5">
      <div className="space-y-7">
        {/* Editorial Studio Brand Lockup matching references */}
        <NavLink to="/" className="flex items-center gap-2.5 px-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#FF8847] text-[#140E0A]">
            <Play className="ml-0.5 h-3 w-3 fill-current" />
          </span>
          <span className="font-editorial text-2xl tracking-tight text-[#F2EEE8]">
            <span className="text-[#FF8847]">AI</span>deo
          </span>
        </NavLink>

        {/* Primary Navigation Links */}
        <nav aria-label="Primary navigation" className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === "/"}
                className={({ isActive }) =>
                  cn(
                    "group flex items-center gap-3 rounded-lg border px-3 py-2.5 text-sm font-medium transition-colors",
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
                        "h-4 w-4 shrink-0 transition-colors",
                        isActive ? "text-[#FF8847]" : "text-[#7D756C] group-hover:text-[#A49B91]"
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

      {/* Bottom Workspace Indicator + Settings/Engine Status */}
      <div className="space-y-3 border-t border-[#211C18] pt-4">
        {hasWorkspaceVideo && activeWorkspaceVideo && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2.5 px-1">
              <div className="relative h-8 w-11 shrink-0 overflow-hidden rounded border border-[#29231F] bg-[#181411]">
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
              title={activeWorkspaceVideo.filename}
              onClick={() => {
                setMobileOpen(false);
                setVideoDeletingState({ videoDeleteError: null });
                setClearConfirmOpen(true);
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              {videoDeleting ? "Deleting..." : "Clear Video"}
            </Button>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 px-1 pt-1">
          <NavLink
            to="/settings"
            className={({ isActive }) =>
              cn(
                "flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1 text-xs transition-colors",
                isActive ? "text-[#F2EEE8]" : "text-[#8C8277] hover:text-[#F2EEE8]"
              )
            }
          >
            <Settings className="h-3.5 w-3.5 shrink-0" />
            <span>Settings</span>
          </NavLink>

          <button
            type="button"
            onClick={checkHealth}
            title={backendHealthError || "Refresh backend connection status"}
            className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[11px] text-[#8C8277] transition-colors hover:text-[#F2EEE8]"
          >
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                isAnyProcessing
                  ? "animate-pulse bg-[#FF8847]"
                  : healthLoading
                    ? "bg-amber-400"
                    : backendHealth?.services
                      ? "bg-[#34D399]"
                      : "bg-red-400"
              )}
            />
            <span>
              {isAnyProcessing
                ? `${processingProgress}%`
                : healthLoading
                  ? "Connecting..."
                  : backendHealth?.services
                    ? "Engine Ready"
                    : "Backend Offline"}
            </span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#0B0908] text-[#F2EEE8] lg:flex">
      {/* Persistent Left Sidebar (Desktop) */}
      <aside className="hidden w-60 shrink-0 border-r border-[#211C18] bg-[#100E0C] lg:sticky lg:top-0 lg:block lg:h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Header */}
      <header className="sticky top-0 z-50 flex items-center justify-between border-b border-[#211C18] bg-[#100E0C] px-4 py-3 lg:hidden">
        <NavLink to="/" className="flex items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[#FF8847] text-[#140E0A]">
            <Play className="ml-0.5 h-3 w-3 fill-current" />
          </span>
          <span className="font-editorial text-xl tracking-tight text-[#F2EEE8]">
            <span className="text-[#FF8847]">AI</span>deo
          </span>
        </NavLink>
        <button
          type="button"
          aria-label="Toggle navigation menu"
          aria-expanded={mobileOpen}
          onClick={() => setMobileOpen((v) => !v)}
          className="rounded-lg border border-[#29231F] bg-[#161310] p-2 text-[#F2EEE8]"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </header>

      {/* Mobile Collapsible Navigation Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-x-0 bottom-0 top-[57px] z-40 bg-black/75 lg:hidden"
          onClick={() => setMobileOpen(false)}
        >
          <div
            className="h-full w-64 border-r border-[#211C18] bg-[#100E0C]"
            onClick={(e) => e.stopPropagation()}
          >
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Content Stage */}
      <div className="flex min-w-0 flex-1 flex-col">
        <main className="min-w-0 flex-1 px-5 py-6 sm:px-8 lg:px-10 lg:py-8">
          <div className="mx-auto max-w-[1280px] space-y-5">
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
