import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/utils/cn";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7c5cfc] disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        primary: "bg-[#7c5cfc] text-white hover:bg-[#6c5ce7] border border-[#7c5cfc]",
        secondary:
          "bg-[#1a1d2e] text-[#e5e7eb] hover:bg-[#22263c] border border-[#2d324d]",
        outline:
          "bg-transparent text-[#d1d5db] hover:bg-[#181b2a] border border-[#282d44]",
        ghost: "bg-transparent text-[#9ca3af] hover:bg-[#181b2a] hover:text-white",
        danger:
          "bg-red-500/15 text-red-400 hover:bg-red-500/25 border border-red-500/30",
        emerald:
          "bg-[#10b981] text-[#0b0d14] font-semibold hover:bg-[#059669] border border-[#10b981]",
      },
      size: {
        sm: "h-8 px-3 text-xs",
        md: "h-10 px-4 text-sm",
        lg: "h-11 px-5 text-sm",
        icon: "h-9 w-9 p-0",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = "button", ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  )
);
Button.displayName = "Button";
