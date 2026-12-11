import { Link } from "react-router-dom";
import {
  ArrowRight,
  Clapperboard,
  Cloud,
  Download,
  Film,
  Sparkles,
} from "lucide-react";
import { Card } from "@/components/common/Card";
import { Badge } from "@/components/common/Badge";
import { Button } from "@/components/common/Button";
import { StatusBanner } from "@/components/common/Alert";
import { useAppStore } from "@/store/useAppStore";

export function DashboardPage() {
  const { backendHealth, backendHealthError, processedVideo, sourceVideo } = useAppStore();

  return (
    <div className="space-y-8">
      {/* Main Application Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#2b2f48] bg-[#1a1c2a] text-2xl">
            <Film className="h-6 w-6 text-[#a78bfa]" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
              AIdeo
            </h1>
            <p className="mt-1 text-sm text-[#8b90a7]">
              AI-Powered Video Editing Application
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={backendHealth?.services?.storage_configured ? "emerald" : "amber"}>
            <Cloud className="h-3 w-3" />
            Backblaze B2 {backendHealth?.services?.storage_configured ? "Connected" : "Config Pending"}
          </Badge>
          {processedVideo && (
            <Link to="/preview">
              <Button variant="outline" size="sm">
                <Download className="h-3.5 w-3.5" />
                View Ready Output
              </Button>
            </Link>
          )}
        </div>
      </div>

      {backendHealthError && (
        <StatusBanner
          variant="error"
          title="Backend API Unreachable"
          description={backendHealthError}
        />
      )}

      {/* Primary Workspace Entry Points */}
      <div className="grid gap-6 md:grid-cols-2">
        <Card className="flex flex-col justify-between border-[#282d44] transition-colors hover:border-[#6c5ce7]">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#6c5ce7]/20 text-[#a78bfa]">
                <Clapperboard className="h-5 w-5" />
              </div>
              <Badge variant="violet">Workspace 1</Badge>
            </div>
            <h2 className="text-lg font-semibold text-white">Video Editor</h2>
            <p className="text-sm leading-relaxed text-[#8b90a7]">
              Upload videos directly to private Backblaze B2 storage, apply MediaPipe AI
              person segmentation with background blur, custom image replacement, or studio
              white backdrops, and preserve original audio with FFmpeg.
            </p>
          </div>
          <div className="mt-6 flex items-center justify-between border-t border-[#1f2336] pt-4">
            <span className="text-xs text-[#6b7280]">
              {sourceVideo ? `Loaded: ${sourceVideo.filename}` : "MP4, MOV, AVI supported"}
            </span>
            <Link to="/editor">
              <Button variant="primary" size="sm">
                Open Editor
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </Link>
          </div>
        </Card>

        <Card className="flex flex-col justify-between border-[#282d44] transition-colors hover:border-[#06b6d4]">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#06b6d4]/20 text-[#67e8f9]">
                <Sparkles className="h-5 w-5" />
              </div>
              <Badge variant="cyan">Workspace 2</Badge>
            </div>
            <h2 className="text-lg font-semibold text-white">AI B-roll Workspace</h2>
            <p className="text-sm leading-relaxed text-[#8b90a7]">
              Transcribe audio with Groq Whisper, extract context-aware visual keywords with
              Groq LLM, browse AI-suggested and manually searched Pixabay footage, and stitch
              non-overlapping B-roll cutaways onto your timeline.
            </p>
          </div>
          <div className="mt-6 flex items-center justify-between border-t border-[#1f2336] pt-4">
            <span className="text-xs text-[#6b7280]">
              5-step guided B-roll pipeline
            </span>
            <Link to="/broll">
              <Button variant="secondary" size="sm">
                Open AI B-roll
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </Link>
          </div>
        </Card>
      </div>

      {/* Capabilities Overview */}
      <Card>
        <h3 className="mb-4 text-sm font-semibold text-white">Platform Capabilities</h3>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-[#1f2336] bg-[#10121c] p-4">
            <div className="text-xs font-semibold text-[#a78bfa]">Person Segmentation</div>
            <p className="mt-1 text-xs leading-relaxed text-[#8b90a7]">
              MediaPipe TFLite segmentation with temporal frame stride and resolution capping.
            </p>
          </div>
          <div className="rounded-xl border border-[#1f2336] bg-[#10121c] p-4">
            <div className="text-xs font-semibold text-[#34d399]">Direct B2 Uploads</div>
            <p className="mt-1 text-xs leading-relaxed text-[#8b90a7]">
              Short-lived presigned PUT &amp; GET URLs stream media directly with private bucket isolation.
            </p>
          </div>
          <div className="rounded-xl border border-[#1f2336] bg-[#10121c] p-4">
            <div className="text-xs font-semibold text-[#67e8f9]">Groq Whisper &amp; LLM</div>
            <p className="mt-1 text-xs leading-relaxed text-[#8b90a7]">
              Speech-to-text timestamps and visual search query curation powered by Groq APIs.
            </p>
          </div>
          <div className="rounded-xl border border-[#1f2336] bg-[#10121c] p-4">
            <div className="text-xs font-semibold text-[#fde68a]">Multi-Clip FFmpeg Overlay</div>
            <p className="mt-1 text-xs leading-relaxed text-[#8b90a7]">
              Combines AI-suggested and manual Pixabay clips with automatic overlap partitioning.
            </p>
          </div>
        </div>
      </Card>
    </div>
  );
}
