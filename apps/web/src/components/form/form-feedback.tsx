import { RefreshCircleIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export function FormErrorAlert({ message }: { message: string | null }) {
  if (!message) {
    return null;
  }
  return (
    <Alert variant="destructive">
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

interface PendingSubmitButtonProps {
  isPending: boolean;
  disabled?: boolean;
  idleLabel: string;
  pendingLabel: string;
  /** The sign-in flow uses the large size; every other form keeps the default. */
  size?: "default" | "lg";
  className?: string;
}

/** Submit button that disables itself and swaps its label while the form is submitting. */
export function PendingSubmitButton({
  isPending,
  disabled,
  idleLabel,
  pendingLabel,
  size = "default",
  className,
}: PendingSubmitButtonProps) {
  return (
    <Button
      type="submit"
      size={size}
      disabled={isPending || disabled}
      aria-busy={isPending}
      className={className}
    >
      {isPending ? (
        <Icon icon={RefreshCircleIcon} className="animate-spin" aria-hidden="true" />
      ) : null}
      {isPending ? pendingLabel : idleLabel}
    </Button>
  );
}
