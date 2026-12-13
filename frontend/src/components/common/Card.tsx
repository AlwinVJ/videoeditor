import * as React from "react";
import { cn } from "@/utils/cn";

export function Card({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "rounded-xl border border-[#29231F] bg-[#12100E] p-5",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function CardHeader({
  className,
  children,
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("mb-4 flex flex-wrap items-center justify-between gap-3", className)}>
      {children}
    </div>
  );
}

export function StepBadge({
  step,
  accent = "coral",
  completed = false,
}: {
  step?: number;
  accent?: "coral" | "violet" | "cyan" | "emerald";
  completed?: boolean;
}) {
  const colors = completed
    ? "bg-[#FF8847] text-[#140E0A] border-[#FF9E66]"
    : {
        coral: "bg-[#FF8847]/15 text-[#FF8847] border-[#FF8847]/40",
        violet: "bg-[#FF8847]/15 text-[#FF8847] border-[#FF8847]/40",
        cyan: "bg-[#38BDF8]/15 text-[#7DD3FC] border-[#38BDF8]/40",
        emerald: "bg-[#34D399]/15 text-[#6EE7B7] border-[#34D399]/40",
      }[accent];

  return (
    <span
      className={cn(
        "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border font-mono text-[11px] font-semibold",
        colors
      )}
    >
      {completed ? "✓" : step}
    </span>
  );
}
