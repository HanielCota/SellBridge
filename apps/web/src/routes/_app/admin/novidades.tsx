import { hasStaffPermission } from "@sellbridge/shared/staff-access";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { AdminPage, AdminPanel } from "@/components/admin-console";
import { AdminRowsSkeleton } from "@/components/admin-console/admin-rows-skeleton";
import { Button } from "@/components/ui/button";
import { formatNewsDay, groupNewsByDay } from "@/features/admin-news/news-entries";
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
  return (
    <div>
      {days.map((day) => (
        <section key={day.date} aria-label={formatNewsDay(day.date)}>
          <h2 className="border-y bg-muted/50 px-5 py-2 text-footnote font-semibold text-muted-foreground">
            <time dateTime={day.date}>{formatNewsDay(day.date)}</time>
          </h2>
          <ul className="divide-y">
            {day.texts.map((text) => (
              <li key={text} className="px-5 py-3 text-sm text-pretty">
                {text}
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
      <AdminPanel flush label="Lista de novidades">
        <NewsList />
      </AdminPanel>
    </AdminPage>
  );
}
