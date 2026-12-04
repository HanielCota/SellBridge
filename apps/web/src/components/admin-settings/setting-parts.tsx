import type { ReactNode } from "react";
import { ErrorState } from "@/components/feedback/error-state";
import { Button } from "@/components/ui/button";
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

interface SaveSettingButtonProps {
  /** The action, read while there is something to save ("Salvar regras"). */
  label: string;
  changed: boolean;
  pending: boolean;
  /** Another reason not to save yet, such as a field with an error. */
  blocked?: boolean;
  onSave: () => void;
}

function saveSettingLabel({ label, changed, pending }: SaveSettingButtonProps): string {
  if (pending) {
    return "Salvando…";
  }
  if (!changed) {
    return "Sem alterações";
  }
  return label;
}

/**
 * The save button of a setting card: the action colour while there is something to save; with
 * nothing changed it stays disabled but readable, and says so instead of a faded "Salvar".
 */
export function SaveSettingButton(props: SaveSettingButtonProps) {
  const blocked = props.blocked ?? false;
  return (
    <Button disabled={!props.changed || blocked || props.pending} onClick={props.onSave}>
      {saveSettingLabel(props)}
    </Button>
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
