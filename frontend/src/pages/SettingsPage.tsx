import { useState } from "react";
import { RefreshCw, RotateCcw, Server, ShieldCheck } from "lucide-react";
import { Card, CardHeader } from "@/components/common/Card";
import { Badge } from "@/components/common/Badge";
import { Button } from "@/components/common/Button";
import { StatusBanner } from "@/components/common/Alert";
import { extractApiErrorMessage, getApiBaseUrl } from "@/services/apiClient";
import { fetchBackendHealth } from "@/services/healthService";
import { useAppStore } from "@/store/useAppStore";

export function SettingsPage() {
  const [refreshing, setRefreshing] = useState(false);
  const { backendHealth, backendHealthError, setBackendHealth, resetAll } = useAppStore();

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const res = await fetchBackendHealth();
      setBackendHealth(res, null);
    } catch (err) {
      setBackendHealth(null, extractApiErrorMessage(err));
    } finally {
      setRefreshing(false);
    }
  };

  const apiBase = getApiBaseUrl();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Settings</h1>
          <p className="mt-0.5 text-sm text-[#8D91A5]">
            Inspect backend connectivity, processing limits, and workspace state.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={handleRefresh} disabled={refreshing}>
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
          Check Backend Health
        </Button>
      </div>

      {backendHealthError && (
        <StatusBanner
          variant="error"
          title="Backend Connection Issue"
          description={backendHealthError}
        />
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Server className="h-4 w-4 text-[#9B82FF]" />
              Backend Services
            </div>
            <Badge variant={backendHealth?.services ? "emerald" : "danger"}>
              {backendHealth?.services ? "Connected" : "Offline"}
            </Badge>
          </CardHeader>

          <dl className="space-y-3 text-sm">
            <div className="flex justify-between gap-2 border-b border-[#1E202E] pb-2">
              <dt className="text-[#8D91A5]">API Base URL</dt>
              <dd className="truncate font-mono text-xs text-white">
                {apiBase || "Not configured"}
              </dd>
            </div>
            <div className="flex justify-between gap-2 border-b border-[#1E202E] pb-2">
              <dt className="text-[#8D91A5]">Backblaze B2 Storage</dt>
              <dd>
                <Badge variant={backendHealth?.services?.storage_configured ? "emerald" : "amber"}>
                  {backendHealth?.services?.storage_configured ? "Configured" : "Pending"}
                </Badge>
              </dd>
            </div>
            <div className="flex justify-between gap-2 border-b border-[#1E202E] pb-2">
              <dt className="text-[#8D91A5]">Groq Transcription &amp; LLM</dt>
              <dd>
                <Badge variant={backendHealth?.services?.groq_configured ? "emerald" : "amber"}>
                  {backendHealth?.services?.groq_configured ? "Configured" : "Pending"}
                </Badge>
              </dd>
            </div>
            <div className="flex justify-between gap-2 border-b border-[#1E202E] pb-2">
              <dt className="text-[#8D91A5]">Pixabay Stock Search</dt>
              <dd>
                <Badge variant={backendHealth?.services?.pixabay_configured ? "emerald" : "amber"}>
                  {backendHealth?.services?.pixabay_configured ? "Configured" : "Pending"}
                </Badge>
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[#8D91A5]">FFmpeg Engine</dt>
              <dd>
                <Badge variant={backendHealth?.services?.ffmpeg_available ? "emerald" : "danger"}>
                  {backendHealth?.services?.ffmpeg_available ? "Available" : "Unavailable"}
                </Badge>
              </dd>
            </div>
          </dl>
        </Card>

        <Card className="flex flex-col justify-between">
          <div>
            <CardHeader>
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <ShieldCheck className="h-4 w-4 text-[#9B82FF]" />
                Processing Limits
              </div>
              <Badge variant="neutral">{backendHealth?.environment || "unknown"}</Badge>
            </CardHeader>

            <dl className="space-y-3 text-sm">
              <div className="flex justify-between border-b border-[#1E202E] pb-2">
                <dt className="text-[#8D91A5]">Max Upload Size</dt>
                <dd className="font-medium text-white">
                  {backendHealth?.limits?.max_upload_size_mb ?? "—"} MB
                </dd>
              </div>
              <div className="flex justify-between border-b border-[#1E202E] pb-2">
                <dt className="text-[#8D91A5]">Max Video Duration</dt>
                <dd className="font-medium text-white">
                  {backendHealth?.limits?.max_video_duration_seconds ?? "—"}s
                </dd>
              </div>
              <div className="flex justify-between border-b border-[#1E202E] pb-2">
                <dt className="text-[#8D91A5]">Max Concurrent Jobs</dt>
                <dd className="font-medium text-white">
                  {backendHealth?.limits?.max_concurrent_jobs ?? "—"}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#8D91A5]">Presigned URL Expiry</dt>
                <dd className="font-medium text-white">
                  {backendHealth?.limits?.presigned_url_expiry_seconds ?? "—"}s
                </dd>
              </div>
            </dl>
          </div>

          <div className="mt-6 border-t border-[#1E202E] pt-4">
            <Button variant="danger" size="sm" onClick={resetAll} className="w-full">
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Client Workspace State
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
