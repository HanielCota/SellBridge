import { DangerCircleIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { Button } from "@/components/ui/button";

interface ErrorStateProps {
  message?: string;
  onRetry?: () => void;
  /** The code of the error report, for the person to send to Support. */
  reportId?: string | null;
}

export function ErrorState({ message, onRetry, reportId }: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-8 text-center"
    >
      <Icon icon={DangerCircleIcon} className="size-8 text-destructive" aria-hidden="true" />
      <p className="text-sm">{message ?? "Esta parte não abriu. Toque em Tentar de novo."}</p>
      {reportId !== undefined && reportId !== null ? (
        <p className="text-xs text-muted-foreground">
          Se for falar com o Suporte, mande este código: {reportId}
        </p>
      ) : null}
      {onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Tentar de novo
        </Button>
      ) : null}
    </div>
  );
}
