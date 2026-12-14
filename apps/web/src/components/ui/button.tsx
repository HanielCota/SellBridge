import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";
import { Slot } from "radix-ui";

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-xl border border-transparent bg-clip-padding text-subhead font-semibold whitespace-nowrap transition-[transform,background-color,color,box-shadow] duration-100 outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-ring active:not-aria-[haspopup]:scale-[0.97] motion-reduce:active:scale-100 disabled:pointer-events-none disabled:opacity-45 aria-disabled:pointer-events-none aria-disabled:opacity-45 aria-invalid:ring-4 aria-invalid:ring-destructive/20 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground hover:bg-[color-mix(in_oklch,var(--primary),black_8%)] disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100",
        // One look for every non-primary button (the "Filtros" / "Ordenar" style): a muted fill,
        // no border. `outline` is kept as a name so existing call sites need no change.
        outline:
          "bg-muted text-foreground hover:bg-[color-mix(in_oklch,var(--muted),var(--foreground)_8%)] aria-expanded:bg-[color-mix(in_oklch,var(--muted),var(--foreground)_8%)]",
        secondary:
          "bg-muted text-foreground hover:bg-[color-mix(in_oklch,var(--muted),var(--foreground)_8%)] aria-expanded:bg-[color-mix(in_oklch,var(--muted),var(--foreground)_8%)]",
        ghost:
          "text-muted-foreground hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground",
        destructive:
          // On hover the fill darkens, so the light-theme text darkens with it to keep 4.5:1.
          "bg-destructive/10 text-destructive hover:bg-destructive/15 hover:text-[color-mix(in_oklch,var(--destructive),black_8%)] focus-visible:outline-destructive dark:bg-destructive/20 dark:text-red-300 dark:hover:bg-destructive/25 dark:hover:text-red-300",
        link: "rounded-md text-brand-text underline-offset-4 hover:underline",
      },
      size: {
        // 44px, the height of the search box and the fields, so a toolbar row lines up.
        default:
          "h-11 gap-2 px-4 has-data-[icon=inline-end]:pr-3.5 has-data-[icon=inline-start]:pl-3.5",
        xs: "h-7 pointer-coarse:h-11 gap-1 rounded-lg px-2.5 text-xs has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-9 pointer-coarse:h-11 gap-1.5 rounded-[0.625rem] px-3 text-sm has-data-[icon=inline-end]:pr-2.5 has-data-[icon=inline-start]:pl-2.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-12 gap-2 px-5 text-base has-data-[icon=inline-end]:pr-4 has-data-[icon=inline-start]:pl-4",
        icon: "size-11",
        "icon-xs":
          "size-7 pointer-coarse:size-11 rounded-lg [&_svg:not([class*='size-'])]:size-3.5",
        "icon-sm": "size-9 pointer-coarse:size-11 rounded-[0.625rem]",
        "icon-lg": "size-12",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : "button";

  return (
    <Comp
      // A plain button never submits a form it happens to sit in; submit buttons say so.
      type={asChild ? undefined : "button"}
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
