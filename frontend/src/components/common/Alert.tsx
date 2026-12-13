import * as React from "react";
import { AlertCircle, CheckCircle2, Info, Loader2 } from "lucide-react";
import { cn } from "@/utils/cn";

export function StatusBanner({
  variant = "info",
  title,
  description,
  className,
}: {
  variant?: "success" | "processing" | "error" | "info";
  title: string;
  description?: string;
  className?: string;
}) {
  const styles = {
    success: "border-[#34D399]/35 bg-[#34D399]/10 text-[#6EE7B7]",
    processing: "border-[#FF8847]/40 bg-[#FF8847]/10 text-[#FFA875]",
    error: "border-red-500/40 bg-red-500/10 text-red-300",
    info: "border-[#29231F] bg-[#141210] text-[#A49B91]",
  }[variant];

  const Icon =
    variant === "success"
      ? CheckCircle2
      : variant === "processing"
        ? Loader2
        : variant === "error"
          ? AlertCircle
          : Info;

  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-xl border px-4 py-3 text-sm",
        styles,
        className
      )}
    >
      <Icon
        className={cn("mt-0.5 h-4 w-4 shrink-0", variant === "processing" && "animate-spin")}
      />
      <div className="min-w-0 flex-1">
        <div className="font-medium text-[#F2EEE8]">{title}</div>
        {description && (
          <div className="mt-0.5 break-words text-xs text-[#A49B91]">{description}</div>
        )}
      </div>
    </div>
  );
}

export function Input({
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        "h-10 w-full rounded-lg border border-[#29231F] bg-[#141210] px-3 text-sm text-[#F2EEE8] placeholder-[#6E665E] focus:border-[#FF8847] focus:outline-none focus:ring-1 focus:ring-[#FF8847] disabled:opacity-50",
        className
      )}
      {...props}
    />
  );
}
