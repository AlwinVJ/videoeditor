import { useCallback, useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useShallow } from "zustand/react/shallow";
import {
  Clapperboard,
  Film,
  Home,
  Menu,
  Moon,
  Play,
  PlaySquare,
  Settings,
  Sparkles,
  Sun,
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

const NAV_ITEMS = [
  { to: "/", label: "Dashboard", icon: Home },
  { to: "/editor", label: "Video Editor", icon: Clapperboard },
  { to: "/broll", label: "AI B-roll", icon: Film },
  { to: "/preview", label: "Preview", icon: PlaySquare },
  { to: "/settings", label: "Settings", icon: Settings },
];

export function AppLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [healthLoading, setHealthLoading] = useState(true);
  const [contrastMode, setContrastMode] = useState<"obsidian" | "slate">("obsidian");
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

  useEffect(() => {
    document.documentElement.classList.toggle("studio-light", contrastMode === "slate");
  }, [contrastMode]);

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
    sourceVideo ?? processedVideo ?? brollOutputVideo ?? brollTargetVideo;
  const hasWorkspaceVideo = Boolean(activeWorkspaceVideo);
  const canClearWorkspace =
    hasWorkspaceVideo && !isAnyProcessing && uploadProgress === null && !videoDeleting;

  const handleConfirmClearWorkspace = async () => {
    try {
      await clearVideoWorkspace();
      setClearConfirmOpen(false);
    } catch {
      // Error surfaced via store videoDeleteError inside ConfirmDialog
    }
  };

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between px-4 py-5">
      <div className="space-y-6">
        {/* Brand Lockup matching reference image */}
        <div className="flex items-center gap-2.5 px-1.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#7C5CFC] to-[#5B38F0] text-white shadow-[0_3px_12px_rgba(109,74,255,0.4)]">
            <Play className="h-3.5 w-3.5 fill-current" />
          </div>
          <div className="min-w-0">
            <div className="text-lg font-bold tracking-tight text-white">AIdeo</div>
          </div>
        </div>

        {/* Navigation Links matching reference */}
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
                    "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-all",
                    isActive
                      ? "bg-gradient-to-r from-[#6D4AFF] to-[#5B38F0] text-white shadow-[0_4px_14px_rgba(109,74,255,0.3)]"
                      : "text-[#8D91A5] hover:bg-[#181A27] hover:text-[#E5E7EB]"
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon
                      className={cn(
                        "h-4 w-4 shrink-0",
                        isActive ? "text-white" : "text-[#7A7F99]"
                      )}
                    />
                    <span className="truncate">{item.label}</span>
                  </>
                )}
              </NavLink>
            );
          })}
        </nav>

        {hasWorkspaceVideo && (
          <div className="border-t border-[#1E202E] pt-4 space-y-2">
            <div className="px-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#6B7088]">
              Workspace Media
            </div>
            <Button
              variant="danger"
              size="sm"
              className="w-full"
              disabled={!canClearWorkspace}
              aria-label="Clear Video"
              title={activeWorkspaceVideo?.filename}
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
      </div>

      {/* Bottom Studio Card + Status + Contrast Toggle */}
      <div className="space-y-3">
        <div className="rounded-xl border border-[#2A254B] bg-gradient-to-b from-[#1A1633] to-[#131320] px-3.5 py-4 text-center">
          <div className="mx-auto mb-2 flex h-7 w-7 items-center justify-center rounded-lg bg-[#6D4AFF]/20 text-[#9B82FF]">
            <Sparkles className="h-3.5 w-3.5" />
          </div>
          <div className="text-xs font-semibold text-white">Edit Smarter</div>
          <div className="text-[11px] text-[#8D91A5]">Create Better</div>
          <div className="mt-2.5 flex items-center justify-center gap-1.5 border-t border-[#262344] pt-2 text-[10px]">
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                isAnyProcessing
                  ? "animate-pulse bg-[#7C5CFC]"
                  : healthLoading
                    ? "bg-amber-400"
                    : backendHealth?.services
                      ? "bg-[#10B981]"
                      : "bg-red-400"
              )}
            />
            <span className="text-[#9EA3B8]">
              {isAnyProcessing
                ? `Processing (${processingProgress}%)`
                : healthLoading
                  ? "Connecting..."
                  : backendHealth?.services
                    ? "Engine Ready"
                    : "Backend Offline"}
            </span>
          </div>
        </div>

        {/* Bottom Surface Contrast Switcher matching reference pill */}
        <div className="flex items-center justify-between px-1">
          <div
            role="group"
            aria-label="Studio surface contrast"
            className="inline-flex items-center rounded-lg border border-[#222436] bg-[#161722] p-0.5"
          >
            <button
              type="button"
              aria-label="Slate studio contrast"
              onClick={() => setContrastMode("slate")}
              className={cn(
                "rounded-md p-1.5 transition-colors",
                contrastMode === "slate"
                  ? "bg-[#23263B] text-white"
                  : "text-[#6B7088] hover:text-[#D1D5DB]"
              )}
            >
              <Sun className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="Obsidian studio contrast"
              onClick={() => setContrastMode("obsidian")}
              className={cn(
                "rounded-md p-1.5 transition-colors",
                contrastMode === "obsidian"
                  ? "bg-[#23263B] text-white"
                  : "text-[#6B7088] hover:text-[#D1D5DB]"
              )}
            >
              <Moon className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={checkHealth}
            className="text-[11px] text-[#7A7F99] transition-colors hover:text-[#D1D5DB]"
            title={backendHealthError || "Refresh backend status"}
          >
            {backendHealthError ? "Retry API" : "API v2"}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#0B0B10] text-[#F1F2F6] lg:flex">
      {/* Desktop Sidebar */}
      <aside className="hidden w-60 shrink-0 border-r border-[#1E202E] bg-[#11121A] lg:sticky lg:top-0 lg:block lg:h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Header */}
      <header className="flex items-center justify-between border-b border-[#1E202E] bg-[#11121A] px-4 py-3 lg:hidden">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-[#7C5CFC] to-[#5B38F0] text-white">
            <Play className="h-3.5 w-3.5 fill-current" />
          </div>
          <span className="text-base font-bold text-white">AIdeo</span>
        </div>
        <button
          type="button"
          aria-label="Toggle navigation menu"
          aria-expanded={mobileOpen}
          onClick={() => setMobileOpen((v) => !v)}
          className="rounded-lg border border-[#26293D] bg-[#161722] p-2 text-[#D1D5DB]"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </header>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 lg:hidden"
          onClick={() => setMobileOpen(false)}
        >
          <div
            className="h-full w-64 border-r border-[#1E202E] bg-[#11121A]"
            onClick={(e) => e.stopPropagation()}
          >
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Content Stage */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top utility bar with studio badge */}
        <div className="hidden items-center justify-end px-8 pt-5 lg:flex">
          <NavLink
            to="/settings"
            title={
              backendHealth?.services
                ? "AIdeo Engine Ready — View Settings"
                : backendHealthError || "View Settings & Connection"
            }
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[#5B38F0] text-xs font-bold text-white shadow-[0_2px_10px_rgba(91,56,240,0.4)] transition-transform hover:scale-105"
          >
            A
          </NavLink>
        </div>

        <main className="min-w-0 flex-1 px-4 py-5 sm:px-8 lg:px-10 lg:pb-10 lg:pt-3">
          <div className="mx-auto max-w-6xl space-y-4">
            {workspaceNotice && (
              <div className="relative">
                <StatusBanner variant="success" title={workspaceNotice} />
                <button
                  type="button"
                  aria-label="Dismiss notification"
                  onClick={clearWorkspaceNotice}
                  className="absolute right-3 top-2.5 rounded p-1 text-[#9EA3B8] hover:text-white"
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
