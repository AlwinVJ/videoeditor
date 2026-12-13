import { useState } from "react";
import {
  Activity,
  CheckCircle2,
  Cpu,
  Database,
  Film,
  HardDrive,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  ShieldCheck,
} from "lucide-react";
import { Card } from "@/components/common/Card";
import { Badge } from "@/components/common/Badge";
import { Button } from "@/components/common/Button";
import { StatusBanner } from "@/components/common/Alert";
import { getApiBaseUrl, isApiBaseConfigured } from "@/services/apiClient";
import {
  diagnoseBackendConnectionError,
  fetchBackendHealth,
  fetchLimitsConfig,
} from "@/services/healthService";
import { useAppStore } from "@/store/useAppStore";
import type { ServiceDiagnostic, ServiceStatus } from "@/types/api";
import { formatFileSize, formatUploadLimitLabel } from "@/utils/format";

function statusBadgeProps(status: ServiceStatus | "unknown"): {
  label: string;
  variant: "emerald" | "violet" | "danger" | "amber" | "neutral";
} {
  switch (status) {
    case "connected":
      return { label: "Connected", variant: "emerald" };
    case "configured":
      return { label: "Configured", variant: "violet" };
    case "authentication_failed":
      return { label: "Auth Failed", variant: "danger" };
    case "bucket_inaccessible":
      return { label: "Bucket Inaccessible", variant: "danger" };
    case "unavailable":
      return { label: "Unavailable", variant: "danger" };
    case "not_configured":
      return { label: "Not configured", variant: "amber" };
    case "not_implemented":
      return { label: "Not implemented", variant: "neutral" };
    default:
      return { label: "Backend Offline", variant: "neutral" };
  }
}

export function SettingsPage() {
  const {
    backendHealth,
    backendHealthError,
    backendHealthErrorTitle,
    limitsConfig,
    setBackendHealth,
    setLimitsConfig,
    resetAll,
  } = useAppStore();

  const [checking, setChecking] = useState(false);
  const [lastCheckedLocal, setLastCheckedLocal] = useState<string | null>(null);
  const [resetMessage, setResetMessage] = useState<string | null>(null);

  const apiBaseUrl = getApiBaseUrl();
  const apiConfigured = isApiBaseConfigured();
  const activeLimits = limitsConfig ?? backendHealth?.limits ?? null;

  const handleCheckHealth = async () => {
    setChecking(true);
    setResetMessage(null);
    try {
      const [healthRes, limitsRes] = await Promise.allSettled([
        fetchBackendHealth(true),
        fetchLimitsConfig(),
      ]);

      setLastCheckedLocal(new Date().toLocaleTimeString());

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
      setChecking(false);
    }
  };

  const handleResetClient = () => {
    resetAll();
    setResetMessage(
      "Client workspace state has been cleared. Cloud objects in Backblaze B2 remain untouched."
    );
  };

  const resolveServiceDiagnostic = (
    key: "storage" | "groq" | "pixabay" | "ffmpeg",
    legacyFlag: boolean | undefined
  ): ServiceDiagnostic | null => {
    if (!backendHealth) return null;
    const detailed = backendHealth.service_details?.[key];
    if (detailed) return detailed;
    if (legacyFlag === true) {
      return {
        status: key === "storage" || key === "ffmpeg" ? "connected" : "configured",
        configured: true,
        available: true,
        message: "Service available.",
      };
    }
    return {
      status: key === "ffmpeg" ? "unavailable" : "not_configured",
      configured: false,
      available: false,
      message:
        key === "ffmpeg"
          ? "FFmpeg binary unavailable on backend host."
          : "Service environment variable is not configured.",
    };
  };

  const serviceRows = [
    {
      key: "storage" as const,
      label: "Backblaze B2 Storage",
      icon: HardDrive,
      diag: resolveServiceDiagnostic("storage", backendHealth?.services.storage_configured),
    },
    {
      key: "groq" as const,
      label: "Groq Whisper & LLM",
      icon: Cpu,
      diag: resolveServiceDiagnostic("groq", backendHealth?.services.groq_configured),
    },
    {
      key: "pixabay" as const,
      label: "Pixabay Stock Search",
      icon: Search,
      diag: resolveServiceDiagnostic("pixabay", backendHealth?.services.pixabay_configured),
    },
    {
      key: "ffmpeg" as const,
      label: "FFmpeg Engine",
      icon: Film,
      diag: resolveServiceDiagnostic("ffmpeg", backendHealth?.services.ffmpeg_available),
    },
  ];

  const checkedTimestamp = backendHealth?.checked_at
    ? new Date(backendHealth.checked_at).toLocaleTimeString()
    : lastCheckedLocal;

  const uploadLimitLabel = activeLimits
    ? formatUploadLimitLabel(activeLimits.max_upload_size_mb, activeLimits.max_upload_size_display)
    : null;

  const uploadLimitBytes =
    activeLimits?.max_upload_size_bytes ??
    (activeLimits ? activeLimits.max_upload_size_mb * 1024 * 1024 : null);

  return (
    <div className="space-y-6 pb-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#211C18] pb-4">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#8C8277]">
            SYSTEM · DIAGNOSTICS
          </div>
          <h1 className="mt-1 font-editorial text-4xl text-[#F2EEE8]">Settings</h1>
          <p className="mt-1 text-xs text-[#A49B91]">
            Backend connectivity diagnostics, service health, and processing limits.
          </p>
        </div>

        <Button
          variant="primary"
          size="md"
          disabled={checking}
          onClick={handleCheckHealth}
        >
          <RefreshCw className={`h-4 w-4 ${checking ? "animate-spin" : ""}`} />
          {checking ? "Checking Backend Health..." : "Check Backend Health"}
        </Button>
      </div>

      {/* Diagnostic Alert Banners */}
      {!apiConfigured && (
        <StatusBanner
          variant="error"
          title="Configuration Error"
          description="The frontend API base URL is missing or invalid. Set VITE_API_BASE_URL (for example http://localhost:8000) in frontend/.env and restart Vite."
        />
      )}

      {apiConfigured && backendHealthError && (
        <StatusBanner
          variant="error"
          title={backendHealthErrorTitle || "Backend Offline"}
          description={backendHealthError}
        />
      )}

      {backendHealth && backendHealth.warnings.length === 0 && (
        <StatusBanner
          variant="success"
          title="Backend Online"
          description="Successfully connected to the AIdeo backend."
        />
      )}

      {backendHealth && backendHealth.warnings.length > 0 && (
        <StatusBanner
          variant="info"
          title="Backend Online — Service Warnings"
          description={backendHealth.warnings.join(" ")}
        />
      )}

      {resetMessage && (
        <StatusBanner variant="success" title="Workspace Reset" description={resetMessage} />
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        {/* Backend API & Integrations Card */}
        <Card className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Server className="h-4 w-4 text-[#FF8847]" />
              <h2 className="text-sm font-semibold text-[#F2EEE8]">Backend Services</h2>
            </div>

            {backendHealth ? (
              <Badge variant="emerald">
                <CheckCircle2 className="h-3 w-3" />
                Online
              </Badge>
            ) : !apiConfigured ? (
              <Badge variant="amber">Not configured</Badge>
            ) : (
              <Badge variant="danger">Offline</Badge>
            )}
          </div>

          <div className="space-y-2 rounded-xl border border-[#241F1B] bg-[#0E0C0A] p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#8C8277]">Configured API URL</span>
              <span className="truncate font-mono text-[#F2EEE8]">
                {apiBaseUrl || "Not configured"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#8C8277]">Environment</span>
              <span className="font-medium text-[#F2EEE8]">
                {backendHealth?.environment ?? "Unavailable"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#8C8277]">Last Checked</span>
              <span className="font-mono text-[#FF8847]">
                {checkedTimestamp || "Not checked yet"}
              </span>
            </div>
          </div>

          <div className="space-y-2.5">
            {serviceRows.map(({ key, label, icon: Icon, diag }) => {
              const badge = statusBadgeProps(diag ? diag.status : "unknown");
              return (
                <div
                  key={key}
                  className="space-y-1 rounded-xl border border-[#241F1B] bg-[#0E0C0A] px-3.5 py-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2 text-xs font-medium text-[#F2EEE8]">
                      <Icon className="h-3.5 w-3.5 shrink-0 text-[#8C8277]" />
                      <span className="whitespace-nowrap">{label}</span>
                      {diag?.version && (
                        <span className="truncate rounded bg-[#181411] px-1.5 py-0.5 font-mono text-[10px] text-[#FF8847]">
                          {diag.version.split("-")[0]}
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {diag?.configured &&
                        diag.status !== "connected" &&
                        diag.status !== "configured" && (
                          <Badge variant="violet">Env Configured</Badge>
                        )}
                      <Badge variant={badge.variant}>{badge.label}</Badge>
                    </div>
                  </div>
                  {diag?.message && (
                    <p className="text-[11px] leading-relaxed text-[#8C8277]">{diag.message}</p>
                  )}
                </div>
              );
            })}
          </div>
        </Card>

        {/* Processing Limits & Client Controls */}
        <div className="space-y-5">
          <Card className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-[#FF8847]" />
                <h2 className="text-sm font-semibold text-[#F2EEE8]">Processing Limits</h2>
              </div>
              {activeLimits ? (
                <Badge variant="cyan">Synced from Backend</Badge>
              ) : (
                <Badge variant="neutral">Backend Offline</Badge>
              )}
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between rounded-xl border border-[#241F1B] bg-[#0E0C0A] px-3.5 py-2.5">
                <span className="text-[#8C8277]">Maximum Upload Size</span>
                <span className="font-semibold text-[#F2EEE8]">
                  {uploadLimitLabel && uploadLimitBytes
                    ? `${uploadLimitLabel} (${uploadLimitBytes.toLocaleString("en-US")} bytes)`
                    : "Unavailable"}
                </span>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-[#241F1B] bg-[#0E0C0A] px-3.5 py-2.5">
                <span className="text-[#8C8277]">Max Video Duration</span>
                <span className="font-semibold text-[#F2EEE8]">
                  {activeLimits
                    ? `${activeLimits.max_video_duration_seconds}s (${Math.round(activeLimits.max_video_duration_seconds / 60)} min)`
                    : "Unavailable"}
                </span>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-[#241F1B] bg-[#0E0C0A] px-3.5 py-2.5">
                <span className="text-[#8C8277]">Max Concurrent Jobs</span>
                <span className="font-semibold text-[#F2EEE8]">
                  {activeLimits ? activeLimits.max_concurrent_jobs : "Unavailable"}
                </span>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-[#241F1B] bg-[#0E0C0A] px-3.5 py-2.5">
                <span className="text-[#8C8277]">Presigned URL Expiry</span>
                <span className="font-semibold text-[#F2EEE8]">
                  {activeLimits
                    ? `${activeLimits.presigned_url_expiry_seconds}s (${Math.round(activeLimits.presigned_url_expiry_seconds / 60)} min)`
                    : "Unavailable"}
                </span>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-[#241F1B] bg-[#0E0C0A] px-3.5 py-2.5">
                <span className="text-[#8C8277]">Multipart Upload Part Size</span>
                <span className="font-semibold text-[#F2EEE8]">
                  {activeLimits?.multipart_part_size_bytes
                    ? `${formatFileSize(activeLimits.multipart_part_size_bytes)} (> ${formatFileSize(activeLimits.multipart_threshold_bytes)})`
                    : "Unavailable"}
                </span>
              </div>
            </div>
          </Card>

          <Card className="space-y-3">
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-[#FF8847]" />
              <h2 className="text-sm font-semibold text-[#F2EEE8]">Client Workspace</h2>
            </div>
            <p className="text-xs leading-relaxed text-[#A49B91]">
              Reset local editor selections, transcript state, and B-roll queue in this browser tab.
              This does not delete any videos or processed outputs stored in Backblaze B2.
            </p>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-1.5 text-[11px] text-[#8C8277]">
                <ShieldCheck className="h-3.5 w-3.5 text-[#34D399]" />
                <span>Direct browser-to-B2 multipart uploads enabled</span>
              </div>
              <Button variant="secondary" size="sm" onClick={handleResetClient}>
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Client Workspace State
              </Button>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
