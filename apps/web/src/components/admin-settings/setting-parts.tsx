import type { ReactNode } from "react";
import { ErrorState } from "@/components/feedback/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/errors";
import { formatAbsoluteTime } from "@/lib/relative-time";

/**
 * What saving changes, written before the click, as one callout under the controls. One line
 * reads as a sentence; several as a list.
 */
export function SaveConsequence({ lines }: { lines: readonly string[] }) {
  if (lines.length === 0) {
    return null;
  }
  return (
    <div className="grid gap-1 rounded-xl bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">
      <p className="font-medium">Ao salvar:</p>
      {lines.length === 1 ? (
        <p>{lines[0]}</p>
      ) : (
        <ul className="grid list-disc gap-1 ps-5">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** "Ligado desde 12/11/2026 14:00": when the saved value started to count. */
export function SinceLine({ label, since }: { label: string; since: string | Date | null }) {
  if (since === null) {
    return null;
  }
  return (
    <p className="text-footnote text-muted-foreground tabular-nums">
      {`${label} desde ${formatAbsoluteTime(new Date(since))}`}
    </p>
  );
}

/** The panel body while the saved value loads or when it could not be read. */
export function SettingQueryState({
  query,
  skeletonClassName,
}: {
  query: { isPending: boolean; isError: boolean; error: unknown; refetch: () => unknown };
  skeletonClassName: string;
}): ReactNode {
  if (query.isPending) {
    return <Skeleton className={skeletonClassName} />;
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  return null;
}
