import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { Slot } from "radix-ui"

import { cn } from "@/lib/utils"

const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full border border-transparent px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 [&>svg]:pointer-events-none [&>svg]:size-3",
  {
    variants: {
      variant: {
        default: "bg-accent text-accent-foreground [a&]:hover:brightness-[.97]",
        secondary:
          "bg-secondary text-secondary-foreground [a&]:hover:bg-secondary/90",
        destructive:
          "bg-tag-problem-bg text-tag-problem focus-visible:ring-destructive/20 [a&]:hover:brightness-[.97]",
        // Status tags (prototype `.tag`): mono, uppercase, soft tint, 4px radius.
        info: "rounded-[4px] bg-tag-info-bg px-[7px] py-[3px] font-mono text-[10.5px] font-normal tracking-[.4px] text-tag-info uppercase",
        problem:
          "rounded-[4px] bg-tag-problem-bg px-[7px] py-[3px] font-mono text-[10.5px] font-normal tracking-[.4px] text-tag-problem uppercase",
        neutral:
          "rounded-[4px] bg-tag-neutral-bg px-[7px] py-[3px] font-mono text-[10.5px] font-normal tracking-[.4px] text-tag-neutral uppercase",
        outline:
          "border-border text-foreground [a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
        ghost: "[a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
        link: "text-primary underline-offset-4 [a&]:hover:underline",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Badge({
  className,
  variant = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "span"

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  )
}

export { Badge, badgeVariants }
