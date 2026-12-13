import { cn } from "@/utils/cn";

export interface AideoLogoProps {
  variant?: "full" | "symbol";
  size?: "sm" | "md" | "lg";
  className?: string;
}

const AIDEO_SYMBOL_PATH =
  "M 6.00 16.14 A 7.00 7.00 0 0 1 16.51 10.08 L 70.79 41.51 A 7.50 7.50 0 0 1 70.79 54.49 L 16.51 85.92 A 7.00 7.00 0 0 1 6.00 79.86 L 6.00 54.85 L 31.15 54.85 A 6.85 6.85 0 0 0 31.15 41.15 L 6.00 41.15 Z";

const SIZE_MAP = {
  sm: { iconClass: "h-5 w-[18px]", textClass: "text-[22px]" },
  md: { iconClass: "h-6 w-[22px]", textClass: "text-[26px]" },
  lg: { iconClass: "h-8 w-[29px]", textClass: "text-[34px]" },
} as const;

export function AideoSymbol({
  className = "h-6 w-[22px]",
}: {
  className?: string;
}) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 88 96"
      fill="none"
      aria-hidden="true"
      className={cn("shrink-0", className)}
    >
      <path d={AIDEO_SYMBOL_PATH} fill="#F08A4B" />
    </svg>
  );
}

export function AideoLogo({
  variant = "full",
  size = "md",
  className,
}: AideoLogoProps) {
  const dims = SIZE_MAP[size];

  return (
    <span
      aria-label="AIdeo"
      className={cn("inline-flex select-none items-center gap-2.5", className)}
    >
      <AideoSymbol className={dims.iconClass} />
      {variant === "full" && (
        <span
          className={cn(
            "font-editorial italic font-normal leading-none tracking-[-0.01em] text-[#F2EEE8]",
            dims.textClass
          )}
        >
          <span className="text-[#FE8743]">AI</span>
          <span className="text-[#F0ECE4]">deo</span>
        </span>
      )}
    </span>
  );
}
