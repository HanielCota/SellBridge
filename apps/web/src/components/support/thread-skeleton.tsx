import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * A conversation or ticket in its own shape while it loads: the way back, the title and its
 * state line, two messages (theirs on the left, yours on the right) and the reply box.
 */
export function ThreadSkeleton({ label }: { label: string }) {
  return (
    <output aria-busy="true" aria-label={label} className="block w-full space-y-6">
      <div className="space-y-3">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-8 w-96 max-w-full" />
        <Skeleton className="h-4 w-full max-w-lg" />
        <Skeleton className="h-4 w-64 max-w-full" />
      </div>
      <div className="space-y-4">
        <Skeleton className="mx-auto h-3 w-16" />
        {[false, true].map((isMine) => (
          <div key={String(isMine)} className={cn("flex gap-3", isMine && "flex-row-reverse")}>
            <Skeleton className="size-8 shrink-0 rounded-full" />
            <Skeleton className="h-16 w-full max-w-md rounded-2xl" />
          </div>
        ))}
      </div>
      <Skeleton className="h-36 w-full rounded-3xl" />
    </output>
  );
}
