import type { ReactNode } from "react";
import { useSeenOnce } from "@/hooks/use-seen-once";
import { cn } from "@/lib/utils";

/**
 * A chart card whose plot (the Recharts drawing) draws from the left once it scrolls into view;
 * its title and buttons stay put.
 */
export function PlotRevealOnView({ children }: { children: ReactNode }) {
  const { ref, seen } = useSeenOnce<HTMLDivElement>();
  return (
    <div ref={ref} className={cn("chart-reveal", seen && "is-seen")}>
      {children}
    </div>
  );
}

/** A chart that draws from the left once it scrolls into view, not while it is still off screen. */
export function RevealOnView({ children }: { children: ReactNode }) {
  const { ref, seen } = useSeenOnce<HTMLDivElement>();
  return (
    <div ref={ref} className={cn("reveal-on-view", seen && "is-seen")}>
      {children}
    </div>
  );
}
