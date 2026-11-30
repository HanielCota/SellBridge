import type { AuditEntry } from "@sellbridge/database/repositories";
import type { ReactNode } from "react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  auditActorLabel,
  auditChange,
  describeAuditEntry,
  describeVisit,
  visitInsideLabels,
  visitSpanLabel,
} from "@/features/admin-audit/audit-copy";
import { auditRowDate, type AuditRow } from "@/features/admin-audit/audit-timeline";
import { formatDeadline } from "@/lib/relative-time";
import { AuditSubject } from "./audit-subject";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7rem_1fr] gap-3 py-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

/** The old and new value, for the actions that keep the old one. */
function ChangeBox({ entry }: { entry: AuditEntry }) {
  const change = auditChange(entry);
  if (change === null) {
    return null;
  }
  return (
    <div className="space-y-1 rounded-xl bg-muted p-3 text-sm">
      <p className="font-medium">{change.label}</p>
      <p>
        Antes: <span className="text-muted-foreground line-through">{change.before}</span>
      </p>
      <p>
        Depois: <span className="font-medium">{change.after}</span>
      </p>
    </div>
  );
}

function VisitInside({ row }: { row: AuditRow }) {
  if (row.kind !== "visit" || row.actions.length === 0) {
    return null;
  }
  return (
    <div className="space-y-1 text-sm">
      <p className="font-medium">Lá dentro</p>
      <ul className="list-disc space-y-0.5 pl-5">
        {visitInsideLabels(row).map((label, index) => (
          <li key={row.actions[index]?.id ?? label}>{label}</li>
        ))}
      </ul>
    </div>
  );
}

function rowEntry(row: AuditRow): AuditEntry {
  return row.kind === "visit" ? row.start : row.entry;
}

function rowTitle(row: AuditRow): string {
  return row.kind === "visit" ? describeVisit(row) : describeAuditEntry(row.entry);
}

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The full story of one line: who, on whom, when, and the before and after when kept. */
export function AuditDetailSheet({ row, onClose }: { row: AuditRow | null; onClose: () => void }) {
  const entry = row === null ? null : rowEntry(row);
  return (
    <Sheet open={row !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <SheetContent className="gap-0 sm:max-w-md">
        {row !== null && entry !== null && (
          <>
            <SheetHeader>
              <SheetTitle>{rowTitle(row)}</SheetTitle>
              <SheetDescription>
                {row.kind === "visit"
                  ? visitSpanLabel(row)
                  : capitalized(formatDeadline(auditRowDate(row)))}
              </SheetDescription>
            </SheetHeader>
            <div className="space-y-4 px-4 pb-6">
              <dl className="divide-y text-sm">
                <Fact label="Quem fez">{auditActorLabel(entry)}</Fact>
                <Fact label="Sobre">
                  <AuditSubject entry={entry} />
                </Fact>
              </dl>
              {row.kind === "entry" && <ChangeBox entry={row.entry} />}
              <VisitInside row={row} />
              {entry.source === "account" && entry.subjectId !== null && (
                <p className="text-footnote text-muted-foreground">
                  Para ver tudo o que aconteceu com esta conta, abra a ficha.
                </p>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
