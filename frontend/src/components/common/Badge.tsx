import * as React from "react";
import { cn } from "@/utils/cn";

export function Badge({
  children,
  variant = "neutral",
  className,
}: {
  children: React.ReactNode;
  variant?: "coral" | "violet" | "cyan" | "emerald" | "amber" | "danger" | "neutral";
  className?: string;
}) {
  const styles = {
    coral: "bg-[#FF8847]/15 text-[#FFA875] border-[#FF8847]/40",
    violet: "bg-[#FF8847]/15 text-[#FFA875] border-[#FF8847]/40",
    cyan: "bg-[#38BDF8]/15 text-[#7DD3FC] border-[#38BDF8]/40",
    emerald: "bg-[#34D399]/15 text-[#6EE7B7] border-[#34D399]/40",
    amber: "bg-[#F59E0B]/15 text-[#FDE68A] border-[#F59E0B]/40",
    danger: "bg-red-500/15 text-red-300 border-red-500/40",
    neutral: "bg-[#1A1613] text-[#A49B91] border-[#29231F]",
  }[variant];

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider",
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
        "h-1.5 w-full overflow-hidden rounded-full border border-[#29231F] bg-[#1A1613]",
        className
      )}
    >
      <div
        className="h-full rounded-full bg-[#FF8847] transition-all duration-300"
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}
