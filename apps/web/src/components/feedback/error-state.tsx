import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/components/icons/icon";
import { Button } from "@/components/ui/button";

interface ErrorStateProps {
  message?: string;
  onRetry?: () => void;
}

export function ErrorState({ message, onRetry }: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-8 text-center"
    >
      <Icon icon={AlertCircleIcon} className="size-8 text-destructive" aria-hidden="true" />
      <p className="text-sm">{message ?? "Esta parte não abriu. Toque em Tentar de novo."}</p>
      {onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Tentar de novo
        </Button>
      ) : null}
    </div>
  );
}
