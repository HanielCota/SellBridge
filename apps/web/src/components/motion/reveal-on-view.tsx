import type { ReactNode } from "react";
import { useSeenOnce } from "@/hooks/use-seen-once";
import { cn } from "@/lib/utils";

/** A chart that draws from the left once it scrolls into view, not while it is still off screen. */
export function RevealOnView({ children }: { children: ReactNode }) {
  const { ref, seen } = useSeenOnce<HTMLDivElement>();
  return (
    <div ref={ref} className={cn("reveal-on-view", seen && "is-seen")}>
      {children}
    </div>
  );
}
