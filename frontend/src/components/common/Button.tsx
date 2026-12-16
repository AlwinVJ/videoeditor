import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/utils/cn";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF8847] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B0908] disabled:pointer-events-none disabled:opacity-45",
  {
    variants: {
      variant: {
        primary:
          "bg-[#FF8847] text-[#140E0A] font-semibold hover:bg-[#F57632] border border-[#FF9E66]/40",
        secondary:
          "bg-[#1B1714] text-[#F2EEE8] hover:bg-[#241E1A] border border-[#29231F]",
        outline:
          "bg-transparent text-[#E5DFD7] hover:bg-[#1B1714] hover:text-[#F2EEE8] border border-[#29231F]",
        ghost: "bg-transparent text-[#A49B91] hover:bg-[#181411] hover:text-[#F2EEE8]",
        danger:
          "bg-red-500/10 text-red-300 hover:bg-red-500/20 border border-red-500/30",
        destructive:
          "bg-red-600 text-white font-semibold hover:bg-red-700 border border-red-500",
        emerald:
          "bg-[#34D399] text-[#0B0908] font-semibold hover:bg-[#10B981] border border-[#34D399]",
      },
      size: {
        sm: "h-8 px-3.5 text-xs",
        md: "h-10 px-5 text-sm",
        lg: "h-11 px-6 text-sm",
        icon: "h-8 w-8 p-0",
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
