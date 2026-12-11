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
        "rounded-2xl border border-[#22263a] bg-[#141622] p-5 shadow-[0_4px_20px_rgba(0,0,0,0.18)]",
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
  accent = "violet",
}: {
  step: number;
  accent?: "violet" | "cyan" | "emerald";
}) {
  const colors = {
    violet: "bg-[#6c5ce7]/20 text-[#a78bfa] border-[#6c5ce7]/40",
    cyan: "bg-[#06b6d4]/20 text-[#67e8f9] border-[#06b6d4]/40",
    emerald: "bg-[#10b981]/20 text-[#34d399] border-[#10b981]/40",
  }[accent];

  return (
    <span
      className={cn(
        "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-bold",
        colors
      )}
    >
      {step}
    </span>
  );
}
