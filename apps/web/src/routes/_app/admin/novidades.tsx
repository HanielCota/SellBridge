import { hasStaffPermission } from "@sellbridge/shared/staff-access";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { AdminPage } from "@/components/admin-console";
import { AdminRowsSkeleton } from "@/components/admin-console/admin-rows-skeleton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  describeNewsDay,
  formatNewsDay,
  groupNewsByDay,
  todayInSaoPaulo,
} from "@/features/admin-news/news-entries";
import { adminListNews } from "@/features/admin-news/news.functions";

/** What changed in SellBridge, for admins; the server function checks the role again. */
export const Route = createFileRoute("/_app/admin/novidades")({
  beforeLoad: ({ context }) => {
    if (!hasStaffPermission(context.session.user.role, "settings.manage")) {
      throw redirect({ to: "/admin/chamados" });
    }
  },
  head: () => ({ meta: [{ title: "Novidades (equipe) | SellBridge" }] }),
  component: NewsPage,
});

function NewsList() {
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
  const days = groupNewsByDay(news.data);
  if (days.length === 0) {
    return <p className="p-5 text-sm text-muted-foreground">Ainda não há novidades.</p>;
  }
  const today = todayInSaoPaulo();
  return (
    <div className="flex flex-col gap-10">
      {days.map((day, index) => (
        <section
          key={day.date}
          aria-label={formatNewsDay(day.date)}
          className="grid gap-3 md:grid-cols-[10rem_1fr] md:gap-8"
        >
          <h2 className="flex items-center gap-2 text-base font-semibold md:pt-5">
            <time dateTime={day.date}>{describeNewsDay(day.date, today)}</time>
            {index === 0 ? <Badge>Novo</Badge> : null}
          </h2>
          <ul className="surface-card flex flex-col gap-4 p-5">
            {day.texts.map((text) => (
              <li key={text} className="flex gap-3 text-sm leading-relaxed text-pretty">
                <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-brand" />
                <span>{text}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function NewsPage() {
  return (
    <AdminPage
      title="Novidades"
      description="O que mudou no SellBridge, do mais novo para o mais antigo."
    >
      <NewsList />
    </AdminPage>
  );
}
