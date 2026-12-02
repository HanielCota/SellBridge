import { cn } from "@/lib/utils";

/** One "used of limit" line with its bar; without a ratio there is only the number. */
export function UsageMeter({
  label,
  value,
  ratio,
}: {
  label: string;
  value: string;
  ratio: number | null;
}) {
  const full = ratio !== null && ratio >= 1;
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm text-muted-foreground">{label}</span>
        <span className="font-heading text-subhead font-semibold tabular-nums">{value}</span>
      </div>
      {ratio === null ? null : (
        <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-foreground/8">
          <div
            className={cn(
              "usage-fill h-full rounded-full transition-[width] duration-300 ease-out-strong motion-reduce:transition-none",
              full ? "bg-destructive" : "bg-brand-strong",
            )}
            style={{ width: `${Math.max(ratio * 100, 2)}%` }}
          />
        </div>
      )}
    </div>
  );
}
