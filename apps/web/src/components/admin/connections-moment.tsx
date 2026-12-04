import { formatAbsoluteTime, formatRelativeTime } from "@/lib/relative-time";

/** A past moment with its date and time written out, and how long ago beside it. */
export function ConnectionMoment({ date, never }: { date: Date | null; never: string }) {
  if (date === null) {
    return <span className="text-muted-foreground">{never}</span>;
  }
  return (
    <time dateTime={date.toISOString()} suppressHydrationWarning>
      {formatAbsoluteTime(date)}{" "}
      <span className="text-muted-foreground">({formatRelativeTime(date)})</span>
    </time>
  );
}
