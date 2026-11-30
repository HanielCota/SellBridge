import type { ReactNode } from "react";
import { ErrorState } from "@/components/feedback/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/errors";
import { formatAbsoluteTime } from "@/lib/relative-time";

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
