import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import {
  Activity,
  Clapperboard,
  Download,
  Film,
  LayoutDashboard,
  Menu,
  Play,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import { Button } from "@/components/common/Button";
import { ErrorBoundary } from "@/components/common/ErrorBoundary";
import { fetchBackendHealth } from "@/services/healthService";
import { extractApiErrorMessage } from "@/services/apiClient";
import { useAppStore } from "@/store/useAppStore";
import { cn } from "@/utils/cn";

const NAV_ITEMS = [
  { to: "/", label: "Dashboard", sub: "Overview & quick launch", icon: LayoutDashboard },
  { to: "/editor", label: "Background & Effects", sub: "Segmentation & blur", icon: Clapperboard },
  { to: "/broll", label: "AI B-roll", sub: "Transcribe & cutaway clips", icon: Sparkles },
  { to: "/preview", label: "Preview & Export", sub: "Compare & download", icon: Download },
];

export function AppLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [healthLoading, setHealthLoading] = useState(true);
  const location = useLocation();
  const {
    backendHealth,
    backendHealthError,
    setBackendHealth,
    processingStatus,
    processingProgress,
    brollTranscriptionStatus,
    brollComposeStatus,
    resetAll,
  } = useAppStore();

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    let cancelled = false;
    const loadHealth = async () => {
      setHealthLoading(true);
      try {
        const res = await fetchBackendHealth();
        if (!cancelled) setBackendHealth(res, null);
      } catch (err) {
        if (!cancelled) setBackendHealth(null, extractApiErrorMessage(err));
      } finally {
        if (!cancelled) setHealthLoading(false);
      }
    };
    loadHealth();
    return () => {
      cancelled = true;
    };
  }, [setBackendHealth]);

  const isAnyProcessing =
    processingStatus === "processing" ||
    processingStatus === "queued" ||
    brollTranscriptionStatus === "processing" ||
    brollComposeStatus === "processing";

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between px-4 py-6">
      <div className="space-y-6">
        {/* Branding Header: AIdeo + Edit • Enhance • Add B-roll */}
        <div className="flex items-center gap-3 px-1">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#7c5cfc] to-[#5b3ce6] text-white shadow-[0_4px_12px_rgba(124,92,252,0.35)]">
            <Play className="h-4 w-4 fill-current" />
          </div>
          <div className="min-w-0">
            <div className="text-lg font-bold leading-tight tracking-tight text-white">AIdeo</div>
            <div className="mt-0.5 text-[11px] leading-snug text-[#8b90a7]">
              Edit • Enhance • Add B-roll
            </div>
          </div>
        </div>

        {/* Navigation Links */}
        <nav aria-label="Primary navigation" className="space-y-1.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === "/"}
                className={({ isActive }) =>
                  cn(
                    "flex items-start gap-3 rounded-xl border px-3.5 py-2.5 transition-colors",
                    isActive
                      ? "border-[#6c5ce7] bg-[#6c5ce7] text-white shadow-[0_4px_16px_rgba(108,92,231,0.35)]"
                      : "border-transparent bg-transparent text-[#d8dbe9] hover:border-[#262b42] hover:bg-[#181b2a]"
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon
                      className={cn(
                        "mt-0.5 h-4 w-4 shrink-0",
                        isActive ? "text-white" : "text-[#9aa0ba]"
                      )}
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-medium leading-tight">{item.label}</div>
                      <div
                        className={cn(
                          "mt-0.5 text-[11px] leading-tight",
                          isActive ? "text-[#e0dcfc]" : "text-[#7b8098]"
                        )}
                      >
                        {item.sub}
                      </div>
                    </div>
                  </>
                )}
              </NavLink>
            );
          })}
        </nav>
      </div>

      {/* Bottom Controls & Engine Status */}
      <div className="space-y-4">
        <Button
          variant="outline"
          size="sm"
          className="w-full"
          disabled={isAnyProcessing}
          onClick={resetAll}
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset Workspace
        </Button>

        <div className="rounded-xl border border-[#23273e] bg-[#161926] p-3.5">
          <div className="flex items-center gap-2.5">
            <div
              className={cn(
                "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs",
                isAnyProcessing
                  ? "border-[#7c5cfc]/40 bg-[#7c5cfc]/20 text-[#a78bfa]"
                  : backendHealthError
                    ? "border-amber-500/40 bg-amber-500/20 text-amber-400"
                    : "border-[#10b981]/40 bg-[#10b981]/20 text-[#10b981]"
              )}
            >
              <Activity className="h-3.5 w-3.5" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white">
                {isAnyProcessing
                  ? `Processing (${processingProgress}%)`
                  : healthLoading
                    ? "Connecting..."
                    : backendHealth?.services
                      ? "Engine Ready"
                      : "Backend Offline"}
              </div>
              <div className="truncate text-[11px] text-[#8b90a7]">
                {backendHealth?.services
                  ? `FFmpeg ${backendHealth.services.ffmpeg_available ? "OK" : "Missing"} • B2 ${
                      backendHealth.services.storage_configured ? "Ready" : "Unconfigured"
                    }`
                  : healthLoading
                    ? "Checking API status"
                    : backendHealthError
                      ? "Check VITE_API_BASE_URL"
                      : "Backend unavailable"}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#0b0d14] text-[#f1f2f6] lg:flex">
      {/* Desktop Fixed Sidebar */}
      <aside className="hidden w-[280px] shrink-0 border-r border-[#1f2336] bg-[#10121c] lg:sticky lg:top-0 lg:block lg:h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Topbar */}
      <header className="flex items-center justify-between border-b border-[#1f2336] bg-[#10121c] px-4 py-3 lg:hidden">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#7c5cfc] text-white">
            <Film className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-bold leading-none text-white">AIdeo</div>
            <div className="text-[10px] text-[#8b90a7]">Edit • Enhance • Add B-roll</div>
          </div>
        </div>
        <button
          type="button"
          aria-label="Toggle navigation menu"
          onClick={() => setMobileOpen((v) => !v)}
          className="rounded-lg border border-[#282d44] bg-[#141622] p-2 text-[#d1d5db]"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </header>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 lg:hidden" onClick={() => setMobileOpen(false)}>
          <div
            className="h-full w-72 border-r border-[#1f2336] bg-[#10121c]"
            onClick={(e) => e.stopPropagation()}
          >
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Content Workspace */}
      <main className="min-w-0 flex-1 px-4 py-6 sm:px-8 lg:px-10 lg:py-8">
        <div className="mx-auto max-w-7xl">
          <ErrorBoundary fallbackTitle="Workspace Rendering Error">
            <Outlet />
          </ErrorBoundary>
        </div>
      </main>
    </div>
  );
}
