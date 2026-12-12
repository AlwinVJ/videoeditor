import * as React from "react";
import { cn } from "@/utils/cn";

export function Badge({
  children,
  variant = "violet",
  className,
}: {
  children: React.ReactNode;
  variant?: "violet" | "cyan" | "emerald" | "amber" | "danger" | "neutral";
  className?: string;
}) {
  const styles = {
    violet: "bg-[#8b5cf6]/15 text-[#c4b5fd] border-[#8b5cf6]/40",
    cyan: "bg-[#06b6d4]/15 text-[#67e8f9] border-[#06b6d4]/40",
    emerald: "bg-[#10b981]/15 text-[#34d399] border-[#10b981]/40",
    amber: "bg-[#f59e0b]/15 text-[#fde68a] border-[#f59e0b]/40",
    danger: "bg-red-500/15 text-red-400 border-red-500/40",
    neutral: "bg-[#1a1d2d] text-[#8b90a7] border-[#282d44]",
  }[variant];

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border px-2 py-0.5 text-[11px] font-semibold tracking-wide",
        styles,
        className
      )}
    >
      {children}
    </span>
  );
}

export function ProgressBar({
  value,
  className,
}: {
  value: number;
  className?: string;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn(
        "h-2 w-full overflow-hidden rounded-full border border-[#23273e] bg-[#10121c]",
        className
      )}
    >
      <div
        className="h-full rounded-full bg-[#7c5cfc] transition-all duration-300"
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}
