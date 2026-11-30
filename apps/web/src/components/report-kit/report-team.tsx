import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { ReportPersonFact, ReportTeamRow } from "@/features/report-kit/report-model";
import { cn } from "@/lib/utils";
import { ReportCard } from "./report-card";

const PILL_CLASSES: Record<ReportTeamRow["standing"]["tone"], string> = {
  danger: "bg-destructive/12 text-destructive",
  warning: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  good: "bg-brand/15 text-brand-text",
  muted: "bg-card text-muted-foreground",
};

const FACT_TONES: Record<ReportPersonFact["tone"], string> = {
  good: "text-brand-text",
  bad: "text-destructive",
  neutral: "",
};

/** The same "Atendente N" as in the spreadsheets: both follow the report's order. */
function displayName(row: ReportTeamRow, index: number, showNames: boolean): string {
  return showNames ? row.name : `Atendente ${index + 1}`;
}

function PersonFacts({ facts }: { facts: readonly ReportPersonFact[] }) {
  return (
    <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-5 print:grid-cols-5">
      {facts.map((fact) => (
        <div key={fact.label} className="flex flex-col rounded-xl bg-card px-3 py-2.5">
          <dt className="text-xs text-muted-foreground">{fact.label}</dt>
          <dd className={cn("text-lg font-semibold tabular-nums", FACT_TONES[fact.tone])}>
            {fact.value}
          </dd>
          <dd className="text-xs text-muted-foreground">{fact.note}</dd>
        </div>
      ))}
    </dl>
  );
}

function PersonRow({ row, name }: { row: ReportTeamRow; name: string }) {
  return (
    <li className="grid gap-4 rounded-2xl bg-muted/70 p-4 break-inside-avoid lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-5">
      <div className="min-w-0">
        <span className="block font-semibold">{name}</span>
        <span className="block text-xs text-muted-foreground">{row.role}</span>
        <p className="mt-2.5 text-sm">
          <span
            className={cn(
              "mr-1 inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap",
              PILL_CLASSES[row.standing.tone],
            )}
          >
            {row.standing.text}
          </span>
          {row.reason}
        </p>
      </div>
      <PersonFacts facts={row.facts} />
    </li>
  );
}

/** The team as the team tab shows it: each person's word, why, and five facts. */
export function ReportTeam({
  rows,
  showNames,
  onShowNamesChange,
  creditRule,
}: {
  rows: readonly ReportTeamRow[];
  showNames: boolean;
  onShowNamesChange: (show: boolean) => void;
  /** Who gets the credit for a ticket, in one sentence; the full rules are in "Como contamos". */
  creditRule: string;
}) {
  return (
    <ReportCard
      title="Equipe"
      note={`${creditRule} Mesma leitura da aba Equipe.`}
      actions={
        <div className="flex min-h-11 items-center gap-2 print:hidden">
          <Switch id="report-show-names" checked={showNames} onCheckedChange={onShowNamesChange} />
          <Label htmlFor="report-show-names">Mostrar nomes</Label>
        </div>
      }
    >
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Ninguém da equipe atuou neste período.</p>
      ) : (
        <ul className="grid gap-3">
          {rows.map((row, index) => (
            <PersonRow key={row.id} row={row} name={displayName(row, index, showNames)} />
          ))}
        </ul>
      )}
    </ReportCard>
  );
}
