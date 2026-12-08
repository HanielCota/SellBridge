import { BRAZIL_TIME_ZONE } from "@sellbridge/shared/brazil-time";
import { AltArrowDownIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import type { ReportCase, ReportCaseTab, ReportRule } from "@/features/report-kit/report-model";
import { caseCount, openingCaseTab } from "@/features/report-kit/report-cases";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ReportCard } from "./report-card";

/**
 * A case link may carry a query ("?query=MOCK-ORD-1"). Handing it whole to `to` glued the
 * profile param onto the query value, so the target was not found: path and search go apart.
 */
function splitHref(href: string): { to: string; search: Record<string, string> } {
  const url = new URL(href, "http://report.local");
  return { to: url.pathname, search: Object.fromEntries(url.searchParams) };
}

function CaseItem({ item, linkLabel }: { item: ReportCase; linkLabel: string }) {
  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-1 border-t border-border py-3 first:border-t-0">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{item.title}</p>
        <p className="text-sm text-muted-foreground">{item.detail}</p>
        {item.meta ? (
          <p className="text-xs text-muted-foreground tabular-nums">{item.meta}</p>
        ) : null}
      </div>
      {item.href ? (
        <Link
          {...splitHref(item.href)}
          className={cn(buttonVariants({ variant: "link" }), "print:hidden")}
        >
          {linkLabel}
        </Link>
      ) : null}
    </li>
  );
}

/** The cases that did not fit: a link straight to the spreadsheet that lists them all. */
function MoreCases({ more, href }: { more: number; href: string | null }) {
  const left = more === 1 ? "Mais 1 caso" : `Mais ${more} casos`;
  if (href === null) {
    return <p className="pt-3 text-footnote text-muted-foreground">{left} na planilha.</p>;
  }
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-3 text-footnote text-muted-foreground">
      {left} não couberam aqui.
      <a
        href={href}
        download
        className={cn(buttonVariants({ variant: "outline", size: "sm" }), "print:hidden")}
      >
        Baixar a planilha com todos
      </a>
    </p>
  );
}

function CaseList({
  tab,
  moreHref,
  linkLabel,
}: {
  tab: ReportCaseTab;
  moreHref: string | null;
  linkLabel: string;
}) {
  if (tab.items.length === 0) {
    return <p className="py-3 text-sm text-muted-foreground">Nenhum caso neste período.</p>;
  }
  return (
    <>
      <ul>
        {tab.items.map((item) => (
          <CaseItem key={item.id} item={item} linkLabel={linkLabel} />
        ))}
      </ul>
      {tab.more > 0 ? <MoreCases more={tab.more} href={moreHref} /> : null}
    </>
  );
}

/**
 * Tabs on screen; on paper every list prints, one under the other, each with its title.
 */
export function ReportCases({
  tabs,
  moreHref = null,
  note = "Os itens que pedem uma ação, com o link para cada um.",
  linkLabel = "Ver item",
}: {
  tabs: readonly ReportCaseTab[];
  /** The spreadsheet that lists every case, for the ones past the first few. */
  moreHref?: string | null;
  note?: string;
  /** The link on each case ("Ver chamado"). */
  linkLabel?: string;
}) {
  const [current, setCurrent] = useState(() => openingCaseTab(tabs));
  if (tabs.length === 0) {
    return null;
  }
  return (
    <ReportCard title="Casos pra olhar" note={note}>
      <div
        role="tablist"
        aria-label="Tipos de caso"
        className="mb-3 flex flex-wrap gap-1.5 print:hidden"
      >
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            id={`report-tab-${tab.key}`}
            aria-selected={tab.key === current}
            aria-controls={`report-panel-${tab.key}`}
            onClick={() => setCurrent(tab.key)}
            className="flex h-11 items-center gap-1.5 rounded-xl whitespace-nowrap bg-muted px-4 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-selected:bg-selected aria-selected:font-medium aria-selected:text-selected-foreground"
          >
            {tab.label}
            <span className="tabular-nums">{caseCount(tab)}</span>
          </button>
        ))}
      </div>
      {tabs.map((tab) => (
        <div
          key={tab.key}
          role="tabpanel"
          id={`report-panel-${tab.key}`}
          aria-labelledby={`report-tab-${tab.key}`}
          className={cn(tab.key !== current && "hidden print:block", "print:mb-4")}
        >
          <h3 className="mb-1 hidden text-sm font-semibold print:block">{tab.label}</h3>
          {tab.note ? <p className="mb-1 text-footnote text-muted-foreground">{tab.note}</p> : null}
          <CaseList tab={tab} moreHref={moreHref} linkLabel={linkLabel} />
        </div>
      ))}
    </ReportCard>
  );
}

/** "Como contamos": opens and closes on screen, always open on paper. */
export function ReportRules({ rules }: { rules: readonly ReportRule[] }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="surface-card rounded-3xl bg-card px-5 break-inside-avoid">
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls="report-rules"
          onClick={() => setOpen((previous) => !previous)}
          className="flex min-h-14 w-full items-center justify-between gap-3 text-left text-subhead font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          Como contamos
          <Icon
            icon={AltArrowDownIcon}
            aria-hidden="true"
            className={cn(
              "size-4 text-muted-foreground transition-transform motion-reduce:transition-none print:hidden",
              open && "rotate-180",
            )}
          />
        </button>
      </h2>
      <dl
        id="report-rules"
        className={cn("grid gap-4 pb-5 sm:grid-cols-2", !open && "hidden print:grid")}
      >
        {rules.map((rule) => (
          <div key={rule.title}>
            <dt className="text-sm font-medium">{rule.title}</dt>
            <dd className="text-sm text-muted-foreground">{rule.text}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

const stampFormatter = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: BRAZIL_TIME_ZONE,
});

/** "Dados guardados em…" for a closed month, and who generated the page and when. */
export function ReportFooter({
  savedAt,
  generatedAt,
  generatedBy,
}: {
  savedAt: string | null;
  generatedAt: string;
  generatedBy: string;
}) {
  return (
    <footer className="flex flex-wrap justify-between gap-2 px-1 text-footnote text-muted-foreground tabular-nums">
      <span>
        {savedAt === null
          ? "Números calculados na hora; o mês é guardado depois que fecha."
          : `Dados guardados em ${stampFormatter.format(new Date(savedAt))}.`}
      </span>
      <span>
        Gerado por {generatedBy} em {stampFormatter.format(new Date(generatedAt))}
      </span>
    </footer>
  );
}
