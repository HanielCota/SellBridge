import { type ComponentProps, useId } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** A labelled text field; the rest of the input's attributes (autocomplete, keyboard) pass through. */
export function Field({
  label,
  value,
  onChange,
  error,
  hint = null,
  // A field that can show an error keeps its line, so the error pushes nothing below it.
  reserveNote = error !== undefined,
  id,
  ...inputProps
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Shown under the field after an action that needs it, announced to screen readers. */
  error?: string | null;
  /** A line of help under the field (what to type, what a lookup found), announced politely. */
  hint?: string | null;
  /** Keeps an empty line under the field, so a message that shows up pushes nothing below it (on by default for a field given an error prop). */
  reserveNote?: boolean;
} & Omit<ComponentProps<typeof Input>, "value" | "onChange">) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const noteId = `${inputId}-note`;
  const message = error ?? null;
  const note = message ?? hint;
  return (
    <div className="grid gap-2">
      <Label htmlFor={inputId}>{label}</Label>
      <Input
        {...inputProps}
        id={inputId}
        value={value}
        aria-invalid={message === null ? undefined : true}
        aria-describedby={note === null ? undefined : noteId}
        onChange={(event) => onChange(event.target.value)}
      />
      {message === null ? null : (
        <span id={noteId} role="alert" className="motion-field-error text-sm text-destructive">
          {message}
        </span>
      )}
      {hint !== null && message === null ? (
        <span id={noteId} aria-live="polite" className="text-footnote text-muted-foreground">
          {hint}
        </span>
      ) : null}
      {reserveNote && note === null ? (
        <span aria-hidden="true" className="text-sm">
          {" "}
        </span>
      ) : null}
    </div>
  );
}
