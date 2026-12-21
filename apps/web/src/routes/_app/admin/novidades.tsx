import { hasStaffPermission } from "@sellbridge/shared/staff-access";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import { AdminPage } from "@/components/admin-console";
import { AdminRowsSkeleton } from "@/components/admin-console/admin-rows-skeleton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  describeNewsDay,
  filterNewsByAudience,
  formatNewsDay,
  groupNewsByDay,
  NEWS_AUDIENCE_LABELS,
  NEWS_FILTERS,
  newsFilterSchema,
  parseNewsFilter,
  todayInSaoPaulo,
  type NewsAudience,
  type NewsFilter,
} from "@/features/admin-news/news-entries";
import { cn } from "@/lib/utils";
import { adminListNews } from "@/features/admin-news/news.functions";

/** What changed in SellBridge, for admins; the server function checks the role again. */
export const Route = createFileRoute("/_app/admin/novidades")({
  beforeLoad: ({ context }) => {
    if (!hasStaffPermission(context.session.user.role, "settings.manage")) {
      throw redirect({ to: "/admin/chamados" });
    }
  },
  validateSearch: z.object({ publico: z.preprocess(parseNewsFilter, newsFilterSchema.optional()) }),
  head: () => ({ meta: [{ title: "Novidades (equipe) | SellBridge" }] }),
  component: NewsPage,
});

const AUDIENCE_BADGE_CLASS: Readonly<Record<NewsAudience, string>> = {
  reseller: "bg-sky-500/12 text-sky-900 dark:text-sky-300",
  supplier: "bg-emerald-500/12 text-emerald-800 dark:text-emerald-300",
  team: "bg-violet-500/12 text-violet-900 dark:text-violet-300",
  all: "bg-muted text-muted-foreground",
};

/** Words and color together, the same on every screen. */
function AudienceBadge({ audience }: { audience: NewsAudience }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 w-fit shrink-0 items-center rounded-full px-2.5 text-xs font-semibold whitespace-nowrap sm:w-24 sm:justify-center",
        AUDIENCE_BADGE_CLASS[audience],
      )}
    >
      {NEWS_AUDIENCE_LABELS[audience]}
    </span>
  );
}

const FILTER_PILLS: readonly { value: NewsFilter | undefined; label: string }[] = [
  { value: undefined, label: "Tudo" },
  ...NEWS_FILTERS.map((value) => ({ value, label: NEWS_AUDIENCE_LABELS[value] })),
];

const EMPTY_FILTER_TEXT: Readonly<Record<NewsFilter, string>> = {
  reseller: "Ainda não há novidades para revendedores.",
  supplier: "Ainda não há novidades para fornecedores.",
  team: "Ainda não há novidades para a equipe.",
};

function FilterPills({
  value,
  onChange,
}: {
  value: NewsFilter | undefined;
  onChange: (value: NewsFilter | undefined) => void;
}) {
  return (
    <fieldset className="flex flex-wrap gap-2">
      <legend className="sr-only">Filtrar novidades por público</legend>
      {FILTER_PILLS.map((pill) => (
        <button
          key={pill.label}
          type="button"
          aria-pressed={pill.value === value}
          onClick={() => onChange(pill.value)}
          className={cn(
            "inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-semibold transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring",
            pill.value === value
              ? "border-transparent bg-selected text-selected-foreground"
              : "border-border bg-card text-foreground hover:bg-muted",
          )}
        >
          {pill.label}
        </button>
      ))}
    </fieldset>
  );
}

const itemCount = new Intl.PluralRules("pt-BR");

function countLabel(count: number): string {
  return `${count} ${itemCount.select(count) === "one" ? "mudança" : "mudanças"}`;
}

function NewsList({ filter }: { filter: NewsFilter | undefined }) {
  const news = useQuery({ queryKey: ["admin", "news"], queryFn: () => adminListNews() });

  if (news.isPending) {
    return <AdminRowsSkeleton label="Carregando novidades" rows={4} />;
  }
  if (news.isError) {
    return (
      <div className="flex flex-wrap items-center gap-3 p-5">
        <output>Não foi possível carregar as novidades.</output>
        <Button variant="outline" size="sm" onClick={() => void news.refetch()}>
          Tentar de novo
        </Button>
      </div>
    );
  }
  const days = groupNewsByDay(filterNewsByAudience(news.data, filter));
  if (days.length === 0) {
    return (
      <p className="surface-card rounded-3xl bg-card p-5 text-sm text-muted-foreground">
        {filter === undefined ? "Ainda não há novidades." : EMPTY_FILTER_TEXT[filter]}
      </p>
    );
  }
  const today = todayInSaoPaulo();
  return (
    <div className="flex flex-col gap-4">
      {days.map((day, index) => (
        <section
          key={day.date}
          aria-label={formatNewsDay(day.date)}
          className="surface-card flex flex-col gap-4 rounded-3xl bg-card p-4 sm:p-6"
        >
          <h2 className="flex flex-wrap items-center gap-x-3 gap-y-1 text-lg font-semibold">
            <time dateTime={day.date}>{describeNewsDay(day.date, today)}</time>
            {index === 0 ? <Badge>Novo</Badge> : null}
            <span className="text-sm font-medium text-muted-foreground">
              {countLabel(day.entries.length)}
            </span>
          </h2>
          <ul className="flex flex-col gap-4">
            {day.entries.map((entry) => (
              <li
                key={entry.text}
                className="flex flex-col items-start gap-1.5 sm:flex-row sm:items-baseline sm:gap-4"
              >
                <AudienceBadge audience={entry.audience} />
                <span className="text-sm leading-relaxed text-pretty">{entry.text}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function NewsPage() {
  const { publico } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <AdminPage
      title="Novidades"
      description="O que mudou no SellBridge, do mais novo para o mais antigo."
    >
      <FilterPills
        value={publico}
        onChange={(next) =>
          void navigate({ search: { publico: next }, replace: true, resetScroll: false })
        }
      />
      <NewsList filter={publico} />
    </AdminPage>
  );
}
