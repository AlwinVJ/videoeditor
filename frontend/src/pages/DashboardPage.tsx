import { Link } from "react-router-dom";
import { ArrowRight, Film, Play, Wand2, Zap } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { Button } from "@/components/common/Button";
import { StatusBanner } from "@/components/common/Alert";
import { useAppStore } from "@/store/useAppStore";

export function DashboardPage() {
  const { backendHealthError, processedVideo, sourceVideo } = useAppStore(
    useShallow((s) => ({
      backendHealthError: s.backendHealthError,
      processedVideo: s.processedVideo,
      sourceVideo: s.sourceVideo,
    }))
  );

  return (
    <div className="space-y-10 py-2 lg:py-6">
      {backendHealthError && (
        <StatusBanner
          variant="error"
          title="Backend API Unreachable"
          description={backendHealthError}
        />
      )}

      {/* Hero Section matching Reference Image 1 (Welcome to AIdeo) */}
      <section className="grid items-center gap-8 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-7">
          <div className="space-y-2">
            <h1 className="text-4xl font-bold tracking-tight text-white sm:text-5xl">
              Welcome to <span className="text-[#7C5CFC]">AIdeo</span>
            </h1>
            <p className="text-xl font-medium text-[#D6D8E5]">Edit. Enhance. Create.</p>
            <p className="text-xs font-medium uppercase tracking-wider text-[#7A7F99]">
              AI-Powered Video Editing Application
            </p>
          </div>

          <p className="max-w-lg text-sm leading-relaxed text-[#8D91A5]">
            Remove backgrounds, add effects and create stunning videos with AI-powered
            tools. Stream directly through private Backblaze B2 storage with Groq
            transcription and FFmpeg rendering.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Link to="/editor">
              <Button variant="primary" size="lg">
                Start Editing
                <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
            <Link to="/broll">
              <Button variant="outline" size="lg">
                AI B-roll Studio
              </Button>
            </Link>
            {processedVideo && (
              <Link to="/preview">
                <Button variant="secondary" size="lg">
                  Preview Output
                </Button>
              </Link>
            )}
          </div>

          {sourceVideo && (
            <div className="text-xs text-[#8D91A5]">
              Active project: <span className="font-medium text-white">{sourceVideo.filename}</span>
            </div>
          )}
        </div>

        {/* Studio Player Visual Frame matching Reference Image 1 */}
        <div className="flex justify-center lg:col-span-5">
          <div className="relative w-full max-w-sm">
            <div className="absolute -inset-6 rounded-full bg-[#6D4AFF]/15 blur-3xl" aria-hidden="true" />
            <div className="relative aspect-[16/10] w-full -rotate-3 rounded-2xl border border-[#3B326B] bg-gradient-to-br from-[#1B1D2E] via-[#131524] to-[#0E0F18] p-4 shadow-[0_20px_50px_rgba(0,0,0,0.6)]">
              <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-xl border border-[#2B2E47] bg-gradient-to-tr from-[#121526] via-[#1B223C] to-[#26234A]">
                <div className="flex h-14 w-14 items-center justify-center rounded-full border border-white/25 bg-white/10 text-white backdrop-blur-sm">
                  <Play className="ml-0.5 h-6 w-6 fill-current" />
                </div>
                <span className="absolute right-2.5 top-2.5 rounded-md border border-[#7C5CFC]/50 bg-[#6D4AFF]/85 px-2 py-0.5 text-[11px] font-bold tracking-wide text-white">
                  AI
                </span>
                <div className="absolute bottom-3 left-3 right-3 flex items-center gap-2">
                  <span className="h-1 flex-1 rounded-full bg-white/15">
                    <span className="block h-full w-2/5 rounded-full bg-[#7C5CFC]" />
                  </span>
                </div>
              </div>
              <div className="mt-2.5 flex items-center justify-between px-1">
                <div className="h-1.5 w-14 rounded-full bg-[#2B2E45]" />
                <div className="h-1.5 w-8 rounded-full bg-[#6D4AFF]/60" />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Bottom 3 Capability Cards matching Reference Image 1 */}
      <section className="grid gap-4 md:grid-cols-3">
        <Link
          to="/editor"
          className="group rounded-xl border border-[#222436] bg-[#14151F] p-5 transition-colors hover:border-[#6D4AFF]/60"
        >
          <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-lg bg-[#6D4AFF]/15 text-[#9B82FF] transition-colors group-hover:bg-[#6D4AFF] group-hover:text-white">
            <Wand2 className="h-4 w-4" />
          </div>
          <h2 className="text-sm font-semibold text-white">Background Removal</h2>
          <p className="mt-1 text-xs leading-relaxed text-[#8D91A5]">
            Remove or blur backgrounds with ease.
          </p>
        </Link>

        <Link
          to="/broll"
          className="group rounded-xl border border-[#222436] bg-[#14151F] p-5 transition-colors hover:border-[#6D4AFF]/60"
        >
          <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-lg bg-[#6D4AFF]/15 text-[#9B82FF] transition-colors group-hover:bg-[#6D4AFF] group-hover:text-white">
            <Film className="h-4 w-4" />
          </div>
          <h2 className="text-sm font-semibold text-white">AI B-roll</h2>
          <p className="mt-1 text-xs leading-relaxed text-[#8D91A5]">
            Add relevant B-roll clips with AI.
          </p>
        </Link>

        <Link
          to={processedVideo ? "/preview" : "/settings"}
          className="group rounded-xl border border-[#222436] bg-[#14151F] p-5 transition-colors hover:border-[#6D4AFF]/60"
        >
          <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-lg bg-[#6D4AFF]/15 text-[#9B82FF] transition-colors group-hover:bg-[#6D4AFF] group-hover:text-white">
            <Zap className="h-4 w-4" />
          </div>
          <h2 className="text-sm font-semibold text-white">Fast Processing</h2>
          <p className="mt-1 text-xs leading-relaxed text-[#8D91A5]">
            Get results quickly.
          </p>
        </Link>
      </section>
    </div>
  );
}
