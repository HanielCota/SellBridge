/** Form-level failure shown as plain text next to the action, without an extra box. */
export function InlineFormError({
  message,
  reserveSpace = false,
}: {
  message: string | null;
  /** Keeps the line empty while there is no message, so the message pushes nothing down. */
  reserveSpace?: boolean;
}) {
  if (!message) {
    return reserveSpace ? (
      <span aria-hidden="true" className="px-1 text-footnote">
        {"\u00a0"}
      </span>
    ) : null;
  }
  return (
    <p role="alert" className="motion-field-error px-1 text-footnote text-destructive">
      {message}
    </p>
  );
}
