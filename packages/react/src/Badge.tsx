// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { VariantProps } from "class-variance-authority";
import { cva } from "class-variance-authority";
import type {
  ComponentPropsWithoutRef,
  ElementRef,
  HTMLAttributes
} from "react";
import { forwardRef } from "react";

import { LuX } from "react-icons/lu";
import { cn } from "./utils/cn";

const badgeVariants = cva(
  "inline-flex items-center rounded-full px-2.5 min-h-6 text-sm leading-5 font-medium tracking-tight whitespace-nowrap truncate border border-transparent transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/80",
        secondary:
          "border-border bg-transparent text-foreground/70 dark:text-secondary-foreground",
        destructive:
          "bg-destructive text-destructive-foreground hover:bg-destructive/80",
        outline: "border-border text-foreground",
        green: "border-success/20 bg-success-subtle text-success",
        yellow: "border-warning/20 bg-warning-subtle text-warning",
        orange: "border-warning/20 bg-warning-subtle text-warning",
        red: "border-destructive/20 bg-destructive-subtle text-destructive",
        blue: "border-info/20 bg-info-subtle text-info",
        gray: "border-border bg-muted text-muted-foreground",
        purple: "border-brand-accent/20 bg-brand-accent/10 text-brand-accent"
      }
    },
    defaultVariants: {
      variant: "default"
    }
  }
);

export interface BadgeProps
  extends HTMLAttributes<HTMLDivElement>, VariantProps<typeof badgeVariants> {}

const Badge = forwardRef<HTMLDivElement, BadgeProps>(
  ({ className, variant, ...props }, ref) => {
    return (
      <div
        ref={ref}
        className={cn(badgeVariants({ variant }), "min-w-0", className)}
        {...props}
      />
    );
  }
);
Badge.displayName = "Badge";

/** An icon-only button: like `IconButton`, it must say what it removes ("Remove Acme"). */
const BadgeCloseButton = forwardRef<
  ElementRef<"button">,
  ComponentPropsWithoutRef<"button"> & { "aria-label": string }
>(({ className, ...props }, ref) => (
  <button
    className={cn(
      "relative ml-1 rounded-full outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 text-muted-foreground hover:text-foreground flex-shrink-0 before:absolute before:-inset-2 before:content-['']",
      className
    )}
    {...props}
  >
    <LuX aria-hidden className="h-3 w-3" />
  </button>
));
BadgeCloseButton.displayName = "BadgeCloseButton";

export { Badge, BadgeCloseButton, badgeVariants };
