import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  "inline-flex select-none items-center justify-center gap-2 rounded-xl font-medium transition-[color,background-color,border-color,box-shadow,transform,opacity] duration-150 ease-out hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-offset-2 focus-visible:ring-offset-ink disabled:pointer-events-none disabled:opacity-50 motion-reduce:transform-none motion-reduce:transition-none",
  {
    variants: {
      variant: {
        primary: "btn-glow-primary bg-accent text-accent-ink hover:bg-accent-dim",
        secondary: "btn-glass text-fg",
        ghost: "text-muted hover:bg-white/[0.06] hover:text-fg",
        success: "border border-accent/30 bg-accent/10 text-accent hover:border-accent/50 hover:bg-accent/20",
        danger: "border border-danger/30 bg-danger/10 text-danger hover:border-danger/45 hover:bg-danger/20",
        outline: "btn-glass text-fg",
      },
      size: {
        sm: "h-10 px-3 text-xs sm:h-8",
        md: "h-10 px-4 text-sm sm:h-9.5",
        lg: "h-11 px-5 text-sm",
        icon: "h-10 w-10 sm:h-9 sm:w-9",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonVariants>;

export function Button({ className, variant, size, type = "button", ...props }: ButtonProps) {
  return <button type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
