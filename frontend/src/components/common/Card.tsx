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
        "rounded-xl border border-[#222436] bg-[#14151F] p-5",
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
  completed = false,
}: {
  step?: number;
  accent?: "violet" | "cyan" | "emerald";
  completed?: boolean;
}) {
  const colors = completed
    ? "bg-[#6D4AFF] text-white border-[#7C5CFC]"
    : {
        violet: "bg-[#6D4AFF] text-white border-[#7C5CFC]",
        cyan: "bg-[#06B6D4]/20 text-[#67E8F9] border-[#06B6D4]/50",
        emerald: "bg-[#10B981]/20 text-[#34D399] border-[#10B981]/50",
      }[accent];

  return (
    <span
      className={cn(
        "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-bold",
        colors
      )}
    >
      {completed ? "✓" : step}
    </span>
  );
}
