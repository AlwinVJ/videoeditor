import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/utils/cn";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6D4AFF] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B0B10] disabled:pointer-events-none disabled:opacity-45",
  {
    variants: {
      variant: {
        primary:
          "bg-[#6D4AFF] text-white hover:bg-[#5B38F0] border border-[#7C5CFC]/50 shadow-[0_2px_12px_rgba(109,74,255,0.28)]",
        secondary:
          "bg-[#181A27] text-[#E5E7EB] hover:bg-[#212436] border border-[#2A2D42]",
        outline:
          "bg-transparent text-[#D1D5DB] hover:bg-[#181A27] hover:text-white border border-[#26293D]",
        ghost: "bg-transparent text-[#8D91A5] hover:bg-[#181A27] hover:text-white",
        danger:
          "bg-red-500/15 text-red-400 hover:bg-red-500/25 border border-red-500/30",
        emerald:
          "bg-[#10B981] text-[#0B0B10] font-semibold hover:bg-[#059669] border border-[#10B981]",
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
