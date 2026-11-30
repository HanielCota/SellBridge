import { cn } from "@/lib/utils";
import { ADMIN_TONE_DOT, ADMIN_TONE_FILL, type AdminTone } from "./admin-tone";

/**
 * A state as a soft pill with a dot and its word, so the meaning never rests on color alone.
 * The one status look of every team page: tables, headers and side facts.
 */
export function AdminStatus({
  tone,
  label,
  dot = true,
  className,
}: {
  tone: AdminTone;
  label: string;
  /** Off in dense lists, where the tinted pill already carries the tone. */
  dot?: boolean;
  className?: string;
}) {
  return (
    <span className={cn("admin-status", ADMIN_TONE_FILL[tone], className)}>
      {dot ? (
        <span aria-hidden="true" className={cn("size-1.5 rounded-full", ADMIN_TONE_DOT[tone])} />
      ) : null}
      {label}
    </span>
  );
}
