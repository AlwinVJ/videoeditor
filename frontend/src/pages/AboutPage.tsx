import { useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowRight, ArrowUpRight } from "lucide-react";
import { AideoSymbol } from "@/components/common/AideoLogo";
import { Button } from "@/components/common/Button";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { useResetEntireWorkspace } from "@/hooks/useWorkflowHandlers";
import { useAppStore } from "@/store/useAppStore";

interface CapabilityItem {
  number: string;
  title: string;
  description: string;
  to: string;
  cta: string;
}

const CAPABILITIES: readonly CapabilityItem[] = [
  {
    number: "01",
    title: "Background Editing",
    description:
      "Remove distracting backgrounds, apply background blur, use a clean white background, or replace the original background with a custom image.",
    to: "/editor",
    cta: "Open Video Editor",
  },
  {
    number: "02",
    title: "AI-Powered B-roll",
    description:
      "Use AI-assisted transcription and stock media discovery to find relevant visual content that complements your video.",
    to: "/broll",
    cta: "Explore AI B-roll",
  },
  {
    number: "03",
    title: "Mixed-Media Editing",
    description:
      "Combine original footage, stock videos, and stock images in a single sequence. Add introductory and thank-you cards to give your video a more complete structure.",
    to: "/broll",
    cta: "Arrange Sequence",
  },
  {
    number: "04",
    title: "Final Preview",
    description:
      "Review your processed video, compare it with the original, and download the final output.",
    to: "/preview",
    cta: "Open Preview",
  },
];

function CapabilityCard({ item }: { item: CapabilityItem }) {
  return (
    <Link
      to={item.to}
      className="group flex h-full flex-col justify-between gap-6 border-b border-[#241F1B] p-6 transition-colors last:border-b-0 hover:bg-[#12100E]/60 sm:p-8 md:border-b-0 md:odd:border-r md:odd:border-[#241F1B] md:[&:nth-child(-n+2)]:border-b md:[&:nth-child(-n+2)]:border-[#241F1B]"
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-4">
          <span className="font-mono text-xs text-[#FF8847]">{item.number}</span>
          <ArrowUpRight className="h-4 w-4 shrink-0 text-[#7D756C] transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-[#FF8847]" />
        </div>
        <h2 className="font-editorial text-3xl text-[#F2EEE8]">{item.title}</h2>
        <p className="text-sm leading-relaxed text-[#A49B91]">{item.description}</p>
      </div>

      <span className="font-mono text-[11px] uppercase tracking-wider text-[#8C8277] transition-colors group-hover:text-[#F2EEE8]">
        {item.cta}
      </span>
    </Link>
  );
}

const WORKFLOW_STEPS = [
  {
    step: "01",
    title: "Upload your video.",
    detail: "Bring in your clip and set up your editing workspace in seconds.",
  },
  {
    step: "02",
    title: "Edit the background.",
    detail: "Keep focus on your subject with clean blur, solid white, or custom scenes.",
  },
  {
    step: "03",
    title: "Enrich your video with B-roll and images.",
    detail: "Pull matching stock clips, visuals, and title cards directly into one timeline.",
  },
  {
    step: "04",
    title: "Preview and download the final cut.",
    detail: "Compare original and processed frames side by side before exporting.",
  },
] as const;

export function AboutPage() {
  const { resetEntireWorkspace } = useResetEntireWorkspace();
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [tooltipVisible, setTooltipVisible] = useState(false);
  const { workspaceResetting, workspaceResetError, setWorkspaceResetState } = useAppStore();

  const handleConfirmResetWorkspace = async () => {
    try {
      await resetEntireWorkspace();
      setResetConfirmOpen(false);
    } catch {
      // Partial or storage failure stays visible in ConfirmDialog for safe retry
    }
  };

  return (
    <div className="space-y-14 pb-8">
      {/* Editorial Opening */}
      <section className="space-y-6 border-b border-[#211C18] pb-10">
        <div className="flex items-center gap-2.5">
          <AideoSymbol className="h-4 w-[14px]" />
          <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#8C8277]">
            ABOUT · AIDEO
          </span>
        </div>

        <h1 className="max-w-3xl font-editorial text-5xl leading-[1.03] tracking-tight text-[#F2EEE8] sm:text-6xl">
          Make every frame count.
        </h1>

        <div className="max-w-2xl space-y-4 text-sm leading-relaxed text-[#A49B91] sm:text-base">
          <p className="text-[#D9D0C5]">
            AIdeo is an AI-powered video editing workspace designed to make video editing simpler
            and more accessible.
          </p>
          <p>
            Upload your video, refine its background, discover relevant stock footage and images,
            arrange your visual story, and create a polished final video — all from one workspace.
          </p>
        </div>
      </section>

      {/* What AIdeo Offers */}
      <section className="space-y-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#8C8277]">
            WHAT AIDEO OFFERS
          </div>
          <span className="font-mono text-xs text-[#6E665E]">4 CORE CAPABILITIES</span>
        </div>

        <div className="grid grid-cols-1 border-y border-[#241F1B] md:grid-cols-2">
          {CAPABILITIES.map((item) => (
            <CapabilityCard key={item.number} item={item} />
          ))}
        </div>
      </section>

      {/* How It Works */}
      <section className="space-y-6">
        <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#8C8277]">
          HOW IT WORKS
        </div>

        <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {WORKFLOW_STEPS.map((item) => (
            <li
              key={item.step}
              className="flex flex-col justify-between gap-4 rounded-2xl border border-[#241F1B] bg-[#12100E] p-5"
            >
              <span className="font-mono text-xs text-[#FF8847]">STEP {item.step}</span>
              <div className="space-y-1.5">
                <h3 className="font-editorial text-2xl leading-snug text-[#F2EEE8]">
                  {item.title}
                </h3>
                <p className="text-xs leading-relaxed text-[#A49B91]">{item.detail}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {/* Closing Section */}
      <section className="flex flex-col items-start justify-between gap-6 rounded-2xl border border-[#29231F] bg-[#12100E] px-6 py-8 sm:flex-row sm:items-center sm:px-8">
        <div className="space-y-1.5">
          <p className="font-editorial text-3xl italic tracking-tight text-[#F2EEE8] sm:text-4xl">
            Your story. Your vision.{" "}
            <span className="text-[#FF8847]">AIdeo.</span>
          </p>
          <p className="text-xs text-[#8C8277]">
            Built for creators who want clean visuals without complex timelines.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Link to="/editor">
            <Button variant="primary" size="lg">
              Start Editing
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
          <Link to="/broll">
            <Button variant="outline" size="md">
              Explore AI B-roll
            </Button>
          </Link>
        </div>
      </section>

      {/* Workspace Reset Section */}
      <section className="rounded-2xl border border-red-500/25 bg-[#120E0D] px-6 py-6 sm:px-8">
        <div className="flex flex-col items-start justify-between gap-5 sm:flex-row sm:items-center">
          <div className="space-y-1.5">
            <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-red-400">
              WORKSPACE MANAGEMENT
            </div>
            <h2 className="font-editorial text-2xl text-[#F2EEE8]">
              Complete Workspace Reset
            </h2>
            <p className="max-w-xl text-xs leading-relaxed text-[#A49B91]">
              Permanently remove all uploaded videos, generated outputs, active jobs, and temporary
              workspace data to start completely fresh.
            </p>
          </div>

          <div
            className="relative inline-block shrink-0"
            onMouseEnter={() => setTooltipVisible(true)}
            onMouseLeave={() => setTooltipVisible(false)}
          >
            <Button
              variant="destructive"
              size="md"
              disabled={workspaceResetting}
              aria-describedby="reset-workspace-warning-tooltip"
              onFocus={() => setTooltipVisible(true)}
              onBlur={() => setTooltipVisible(false)}
              onClick={() => {
                setWorkspaceResetState({ workspaceResetError: null });
                setResetConfirmOpen(true);
              }}
              className="rounded-lg bg-red-600 text-white hover:bg-red-700"
            >
              <AlertTriangle className="h-4 w-4" />
              Reset Workspace
            </Button>

            {tooltipVisible && (
              <div
                id="reset-workspace-warning-tooltip"
                role="tooltip"
                className="absolute bottom-full right-0 z-40 mb-2.5 w-80 max-w-[calc(100vw-3rem)] rounded-lg border border-red-500/40 bg-[#1B1210] p-3 text-xs leading-relaxed text-red-100 shadow-2xl"
              >
                Warning: This action permanently deletes your stored videos, processing jobs,
                generated outputs, and workspace data. All processing will be lost, and you will
                need to start again from the beginning.
              </div>
            )}
          </div>
        </div>
      </section>

      <ConfirmDialog
        open={resetConfirmOpen}
        title="Reset Entire Workspace?"
        description="This action will permanently delete your uploaded videos, processed videos, generated files, active processing jobs, and associated workspace data from cloud storage. This action cannot be undone."
        confirmLabel="Reset Everything"
        confirmingLabel="Resetting..."
        cancelLabel="Cancel"
        confirmVariant="destructive"
        requireConfirmText="RESET"
        confirmInputLabel="Type RESET before confirming"
        confirmPlaceholder="RESET"
        confirming={workspaceResetting}
        errorMessage={workspaceResetError}
        onCancel={() => {
          setWorkspaceResetState({ workspaceResetError: null });
          setResetConfirmOpen(false);
        }}
        onConfirm={handleConfirmResetWorkspace}
      />
    </div>
  );
}
