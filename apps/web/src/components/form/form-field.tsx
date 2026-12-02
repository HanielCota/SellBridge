import type { ComponentProps } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { HintedText } from "@/components/ui/hint";
import { cn } from "@/lib/utils";

/** Extracts a readable message from TanStack Form errors (Standard Schema issues or strings). */
export function firstErrorMessage(errors: readonly unknown[]): string | null {
  const [first] = errors;
  if (first === undefined || first === null) {
    return null;
  }
  if (typeof first === "string") {
    return first;
  }
  if (typeof first === "object" && "message" in first && typeof first.message === "string") {
    return first.message;
  }
  return "Confira o que você digitou neste campo";
}

interface TextFieldProps extends Omit<ComponentProps<typeof Input>, "id" | "onChange" | "value"> {
  id: string;
  label: string;
  /** A legend on the label, opened on hover or tap (the label stays the field's name). */
  hint?: string | undefined;
  value: string;
  errors: readonly unknown[];
  onValueChange: (value: string) => void;
  /** A short line under the field (an example, a rule); an error takes its place while it shows. */
  note?: string | undefined;
  /**
   * Keeps the line under the field even when empty, so an error that shows pushes nothing down
   * (on by default; off for a field that never shows an error).
   */
  reserveMessageLine?: boolean | undefined;
}

/**
 * The line under a field: its error, else its note. With room reserved, the error and the note
 * share one spot sized to the taller, so the error showing or clearing moves nothing.
 */
export function FieldFooter({
  errorId,
  message,
  note,
  reserve,
}: {
  errorId: string;
  message: string | null;
  note: string | undefined;
  reserve: boolean;
}) {
  const error =
    message === null ? null : (
      <p id={errorId} className="text-sm text-destructive">
        {message}
      </p>
    );
  if (!reserve && note === undefined) return error;
  // The reserved line sits close to its field and borrows part of the gap below, so a form
  // grows little for a line that is usually empty.
  return (
    <div className={cn("-mt-1 grid *:col-start-1 *:row-start-1", reserve && "-mb-2 min-h-5")}>
      {note === undefined ? null : (
        <p
          aria-live="polite"
          className={cn("text-xs text-muted-foreground", message !== null && "invisible")}
          aria-hidden={message === null ? undefined : true}
        >
          {note}
        </p>
      )}
      {error}
    </div>
  );
}

export function TextField({
  id,
  label,
  hint,
  value,
  errors,
  onValueChange,
  note,
  reserveMessageLine = true,
  ...inputProps
}: TextFieldProps) {
  const message = firstErrorMessage(errors);
  const errorId = `${id}-error`;
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>
        {hint === undefined ? (
          label
        ) : (
          <HintedText label={hint} focusable={false} className="hinted-term">
            {label}
          </HintedText>
        )}
      </Label>
      <Input
        id={id}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        aria-invalid={message ? true : undefined}
        aria-describedby={message ? errorId : undefined}
        {...inputProps}
      />
      <FieldFooter errorId={errorId} message={message} note={note} reserve={reserveMessageLine} />
    </div>
  );
}
