import { Skeleton } from "@/components/ui/skeleton";

const ROW_KEYS = ["a", "b", "c", "d", "e", "f"] as const;

/**
 * A list loading in its own shape: a few rows of a leading mark, a name over a short line and a
 * value on the right, so the panel keeps its size and nothing jumps when the rows arrive.
 */
export function AdminRowsSkeleton({ label, rows = 5 }: { label: string; rows?: number }) {
  return (
    <output aria-label={label} className="block divide-y divide-border">
      {ROW_KEYS.slice(0, rows).map((key) => (
        <div key={key} className="flex items-center gap-4 px-5 py-4">
          <Skeleton className="size-9 shrink-0 rounded-xl" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 w-56 max-w-full" />
            <Skeleton className="h-3.5 w-80 max-w-full" />
          </div>
          <Skeleton className="h-4 w-24 shrink-0 max-sm:hidden" />
        </div>
      ))}
    </output>
  );
}
