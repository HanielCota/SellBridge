import { supportMetricsSearchSchema } from "@sellbridge/shared/schemas";
import { hasStaffPermission } from "@sellbridge/shared/staff-access";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { SupportDownloadMenu } from "@/components/admin-report/admin-download-menu";
import type { ReactNode } from "react";
import { AdminPage } from "@/components/admin-console";
import { ErrorState } from "@/components/feedback/error-state";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  BoardView,
  PersonView,
  type SearchPatch,
} from "@/components/support-performance/performance-views";
import { supportPerformanceQueryOptions } from "@/features/support/support.queries";
import { errorMessage } from "@/lib/errors";
import { prefetchOnServer } from "@/lib/prefetch";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/admin/chamados/metricas")({
  validateSearch: supportMetricsSearchSchema,
  beforeLoad: ({ context }) => {
    if (!hasStaffPermission(context.session.user.role, "support.metrics")) {
      throw redirect({ to: "/admin/chamados" });
    }
  },
  loaderDeps: ({ search }) => ({
    period: search.period,
    from: search.from,
    to: search.to,
    origem: search.origem,
  }),
  loader: ({ context, deps }) =>
    prefetchOnServer(context.queryClient, supportPerformanceQueryOptions(deps)),
  head: () => ({ meta: [{ title: "Desempenho do suporte | SellBridge" }] }),
  component: SupportPerformancePage,
});

/** Same shape as the loaded overview (controls, number strip, panels), so nothing jumps. */
function PerformanceSkeleton() {
  return (
    <output className="block space-y-4" aria-busy="true" aria-label="Carregando o desempenho">
      <Skeleton className="h-11 w-full rounded-xl" />
      <Skeleton className="h-32 rounded-2xl" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-72 rounded-2xl" />
        <Skeleton className="h-72 rounded-2xl" />
      </div>
    </output>
  );
}

/** The page's shell while the report is not there: same header, so the title never moves. */
function PendingPage({ children }: { children: ReactNode }) {
  return <AdminPage title="Desempenho do suporte">{children}</AdminPage>;
}

function MissingPersonAlert({ onBack }: { onBack: () => void }) {
  return (
    <Alert>
      <AlertTitle>Essa pessoa não aparece na equipe deste período.</AlertTitle>
      <AlertDescription>
        <Button variant="link" className="h-auto p-0" onClick={onBack}>
          Ver a equipe
        </Button>
      </AlertDescription>
    </Alert>
  );
}

function SupportPerformancePage() {
  const search = Route.useSearch();
  const { session } = Route.useRouteContext();
  const navigate = useNavigate({ from: Route.fullPath });
  const query = useQuery(
    supportPerformanceQueryOptions({
      period: search.period,
      from: search.from,
      to: search.to,
      origem: search.origem,
    }),
  );

  function updateSearch(patch: SearchPatch) {
    void navigate({ search: (previous) => ({ ...previous, ...patch }), replace: true });
  }

  if (query.isPending) {
    return (
      <PendingPage>
        <PerformanceSkeleton />
      </PendingPage>
    );
  }
  if (query.isError) {
    return (
      <PendingPage>
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </PendingPage>
    );
  }
  const report = query.data;
  const agent = report.team.find((member) => member.id === search.pessoa);
  return (
    // While a new period loads, the previous figures stay but dim, so the change reads as pending.
    <div
      aria-busy={query.isPlaceholderData}
      className={cn("transition-opacity", query.isPlaceholderData && "opacity-60")}
    >
      {agent ? (
        <PersonView
          report={report}
          search={search}
          onChange={updateSearch}
          agent={agent}
          canReassign={hasStaffPermission(session.user.role, "support.assign_others")}
        />
      ) : (
        <BoardView
          report={report}
          search={search}
          onChange={updateSearch}
          download={<SupportDownloadMenu role={session.user.role} />}
          notice={
            search.pessoa === undefined ? null : (
              <MissingPersonAlert onBack={() => updateSearch({ pessoa: undefined })} />
            )
          }
        />
      )}
    </div>
  );
}
