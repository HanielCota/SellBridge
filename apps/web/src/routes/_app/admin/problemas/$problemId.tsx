import { CheckIcon, CopyIcon, RestartIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { PROBLEM_AREA_LABELS, PROBLEM_SERVICE_LABELS } from "@sellbridge/shared/problem-areas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import {
  AdminDetailLayout,
  AdminFacts,
  AdminPage,
  AdminPanel,
  AdminStatus,
  type AdminBack,
  type AdminFact,
} from "@/components/admin-console";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { ErrorState } from "@/components/feedback/error-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  type MoneyProblemState,
  moneyResolveConfirmation,
  moneyResolveHint,
  moneyStateOf,
} from "@/features/admin-problems/money-resolve";
import { occurrencesLabel, problemWhenLabel } from "@/features/admin-problems/problem-copy";
import {
  type adminGetProblem,
  adminRetryProblem,
  adminSetProblemResolved,
} from "@/features/admin-problems/problems.functions";
import {
  PROBLEMS_QUERY_KEY,
  problemQueryOptions,
} from "@/features/admin-problems/problems.queries";
import {
  heldPaymentDecisionQueryOptions,
  manualRefundQueryOptions,
} from "@/features/supplier-payments/asaas.queries";
import { serverLogMomentWindow } from "@/features/admin-problems/server-log-window";
import { teamRefundQueryOptions } from "@/features/supplier-payments/team-refund.queries";
import { errorMessage } from "@/lib/errors";
import { formatAbsoluteTime } from "@/lib/relative-time";
import { prefetchOnServer } from "@/lib/prefetch";
import { HeldPaymentDecision } from "@/components/admin-problems/held-payment-decision";
import { ManualRefundGuide } from "@/components/admin-problems/manual-refund-guide";
import { ProblemTeamRefund } from "@/components/admin-problems/team-refund";

type ProblemDetail = Awaited<ReturnType<typeof adminGetProblem>>;

export const Route = createFileRoute("/_app/admin/problemas/$problemId")({
  loader: ({ context, params }) =>
    prefetchOnServer(context.queryClient, problemQueryOptions(params.problemId)),
  head: () => ({ meta: [{ title: "Problema (equipe) | SellBridge" }] }),
  component: ProblemPage,
});

const BACK: AdminBack = { to: "/admin/problemas", label: "Problemas" };

/** Resolving is one click with "Desfazer" on the notice: it changes nothing outside this list. */
function useResolveProblem(problemId: string) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: (resolved: boolean) => adminSetProblemResolved({ data: { problemId, resolved } }),
    onSuccess: async (_result, resolved) => {
      if (resolved) {
        toast.success("Problema marcado como resolvido", {
          action: { label: "Desfazer", onClick: () => mutation.mutate(false) },
        });
      }
      if (!resolved) {
        toast.success("Problema reaberto");
      }
      await queryClient.invalidateQueries({ queryKey: PROBLEMS_QUERY_KEY });
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
  return mutation;
}

/** "Resolvido em 13/11 14:02 por Ana": who closed it and when, for the facts rail. */
function resolvedFacts(problem: ProblemDetail): AdminFact[] {
  if (problem.resolvedAt === null) {
    return [];
  }
  const who = problem.resolvedByName === null ? "" : ` por ${problem.resolvedByName}`;
  const when = formatAbsoluteTime(new Date(problem.resolvedAt));
  return [{ key: "resolved", label: "Resolvido", value: `Resolvido em ${when}${who}` }];
}

function ProblemStatus({ problem }: { problem: ProblemDetail }) {
  if (problem.resolvedAt === null) {
    return <AdminStatus tone="warning" label="Em aberto" />;
  }
  return <AdminStatus tone="success" label="Resolvido" />;
}

/** Runs again what the problem is about; the problem closes, and a new failure opens it again. */
function useRetryProblem(problemId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => adminRetryProblem({ data: { problemId } }),
    onSuccess: async (result) => {
      toast.success(result.message);
      await queryClient.invalidateQueries({ queryKey: PROBLEMS_QUERY_KEY });
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
}

function RetryButton({ problem }: { problem: ProblemDetail }) {
  const mutation = useRetryProblem(problem.id);
  return (
    <Button disabled={mutation.isPending} onClick={() => mutation.mutate()}>
      <Icon icon={RestartIcon} aria-hidden="true" />
      {mutation.isPending ? "Tentando de novo…" : "Tentar de novo"}
    </Button>
  );
}

function isMoneyProblemDetail(problem: ProblemDetail): boolean {
  return (
    problem.heldPaymentId !== null ||
    problem.manualRefundId !== null ||
    problem.teamRefundId !== null
  );
}

function ResolveButton({
  problem,
  secondary = false,
}: {
  problem: ProblemDetail;
  secondary?: boolean;
}) {
  const mutation = useResolveProblem(problem.id);
  if (problem.resolvedAt !== null) {
    return (
      <Button
        variant="outline"
        disabled={mutation.isPending}
        onClick={() => mutation.mutate(false)}
      >
        {mutation.isPending ? "Reabrindo…" : "Reabrir problema"}
      </Button>
    );
  }
  return (
    <Button
      variant={secondary ? "outline" : "default"}
      disabled={mutation.isPending}
      onClick={() => mutation.mutate(true)}
    >
      <Icon icon={CheckIcon} aria-hidden="true" />
      {mutation.isPending ? "Salvando…" : "Marcar como resolvido"}
    </Button>
  );
}

/**
 * The record's actions in the header. With a retry, it is the one main action and resolving by
 * hand steps back. An open money problem resolves at the end of its money panel instead.
 */
function problemActions(problem: ProblemDetail): ReactNode {
  if (problem.resolvedAt === null && isMoneyProblemDetail(problem)) {
    return undefined;
  }
  if (problem.resolvedAt !== null || !problem.canRetry) {
    return <ResolveButton problem={problem} />;
  }
  return (
    <>
      <ResolveButton problem={problem} secondary />
      <RetryButton problem={problem} />
    </>
  );
}

/** Where the refund or the protected payment stands; null while it loads. */
function useMoneyState(problem: ProblemDetail): MoneyProblemState | "unreadable" | null {
  const refund = useQuery({
    ...manualRefundQueryOptions(problem.manualRefundId ?? ""),
    enabled: problem.manualRefundId !== null,
  });
  const held = useQuery({
    ...heldPaymentDecisionQueryOptions(problem.heldPaymentId ?? ""),
    enabled: problem.heldPaymentId !== null,
  });
  const team = useQuery({
    ...teamRefundQueryOptions(problem.teamRefundId ?? ""),
    enabled: problem.teamRefundId !== null,
  });
  return moneyStateOf({
    manualRefund: problem.manualRefundId === null ? null : refund,
    heldPayment: problem.heldPaymentId === null ? null : held,
    teamRefund: problem.teamRefundId === null ? null : team,
  });
}

/**
 * "Marcar como resolvido" after the money steps: the main button once the money moved; while it
 * waits, a quieter one that first asks whether the money really came back.
 */
function MoneyResolve({ problem }: { problem: ProblemDetail }) {
  const state = useMoneyState(problem);
  const mutation = useResolveProblem(problem.id);
  const [asking, setAsking] = useState(false);
  if (state === null) {
    return null;
  }
  if (state === "unreadable") {
    return <ResolveButton problem={problem} />;
  }
  const confirmation = moneyResolveConfirmation(state);
  const hint = moneyResolveHint(state);
  return (
    <div className="grid gap-2">
      <Button
        className="w-fit"
        variant={confirmation === null ? "default" : "outline"}
        disabled={mutation.isPending}
        aria-describedby={hint === null ? undefined : "money-resolve-hint"}
        onClick={() => (confirmation === null ? mutation.mutate(true) : setAsking(true))}
      >
        <Icon icon={CheckIcon} aria-hidden="true" />
        {mutation.isPending ? "Salvando…" : "Marcar como resolvido"}
      </Button>
      {hint === null ? null : (
        <p id="money-resolve-hint" className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
      {confirmation === null ? null : (
        <ConfirmDialog
          open={asking}
          onOpenChange={setAsking}
          title={confirmation.title}
          description={confirmation.description}
          confirmLabel={confirmation.confirmLabel}
          pendingLabel="Salvando…"
          cancelLabel="Voltar"
          isPending={mutation.isPending}
          onConfirm={() => mutation.mutate(true, { onSuccess: () => setAsking(false) })}
        />
      )}
    </div>
  );
}

function AccountValue({ problem }: { problem: ProblemDetail }) {
  if (problem.accountName === null) {
    return <span className="font-normal text-muted-foreground">Sem conta ligada</span>;
  }
  if (problem.accountUserId === null) {
    return problem.accountName;
  }
  return (
    <Link
      to="/admin/clientes/$userId"
      params={{ userId: problem.accountUserId }}
      className="underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground"
    >
      {problem.accountName}
    </Link>
  );
}

function summaryFacts(problem: ProblemDetail): AdminFact[] {
  return [
    ...resolvedFacts(problem),
    { key: "last", label: "Última vez", value: problemWhenLabel(new Date(problem.lastSeenAt)) },
    { key: "first", label: "Primeira vez", value: problemWhenLabel(new Date(problem.firstSeenAt)) },
    {
      key: "occurrences",
      label: "Repetições",
      value: <span className="tabular-nums">{occurrencesLabel(problem.occurrences)}</span>,
    },
  ];
}

function customerFacts(problem: ProblemDetail): AdminFact[] {
  return [
    { key: "account", label: "Conta", value: <AccountValue problem={problem} /> },
    { key: "store", label: "Loja", value: problem.storeName ?? "Sem loja ligada" },
  ];
}

function ProblemAside({ problem }: { problem: ProblemDetail }) {
  return (
    <>
      <AdminPanel title="Resumo">
        <AdminFacts facts={summaryFacts(problem)} />
      </AdminPanel>
      <AdminPanel title="Cliente">
        <AdminFacts facts={customerFacts(problem)} />
      </AdminPanel>
    </>
  );
}

function CopyDetailsButton({ details }: { details: string }) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(details);
      toast.success("Detalhes copiados", { id: "clipboard-copied" });
    } catch {
      toast.error("Não deu para copiar. Marque o texto e copie à mão.");
    }
  }
  return (
    <Button variant="outline" size="sm" onClick={() => void copy()}>
      <Icon icon={CopyIcon} aria-hidden="true" />
      Copiar detalhes
    </Button>
  );
}

/** For the developer: the log event and its fields, already without personal data or secrets. */
function TechnicalDetails({ problem }: { problem: ProblemDetail }) {
  return (
    <AdminPanel
      title="Detalhes técnicos"
      label="Detalhes técnicos"
      description="O registro como o sistema gravou, sem dados pessoais nem senhas."
      actions={<CopyDetailsButton details={problem.technicalDetails} />}
    >
      <pre className="max-h-[28rem] overflow-auto overscroll-contain rounded-xl bg-muted p-4 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">
        {problem.technicalDetails}
      </pre>
    </AdminPanel>
  );
}

/** The server's log entries around the problem, and the whole path of its latest occurrence. */
function ServerLogLinks({ problem }: { problem: ProblemDetail }) {
  const moment = serverLogMomentWindow(new Date(problem.lastSeenAt));
  return (
    <AdminPanel
      title="Registros do servidor"
      label="Registros do servidor"
      description="O que o site e o robô registraram em volta da última vez que isso aconteceu."
    >
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" asChild>
          <Link to="/admin/problemas/registros" search={moment}>
            Ver registros desse momento
          </Link>
        </Button>
        {problem.traceId === null ? null : (
          <Button variant="outline" asChild>
            <Link to="/admin/problemas/registros" search={{ trace: problem.traceId, period: "7d" }}>
              Ver o caminho completo
            </Link>
          </Button>
        )}
      </div>
    </AdminPanel>
  );
}

/** The money decision comes first: it is the part of the problem that waits on the team. */
function ProblemMain({ problem }: { problem: ProblemDetail }) {
  const resolvesHere = problem.resolvedAt === null && isMoneyProblemDetail(problem);
  return (
    <>
      {problem.heldPaymentId === null ? null : (
        <HeldPaymentDecision shipmentPaymentId={problem.heldPaymentId} />
      )}
      {problem.teamRefundId === null ? null : (
        <ProblemTeamRefund shipmentPaymentId={problem.teamRefundId} />
      )}
      {problem.manualRefundId === null ? null : (
        <ManualRefundGuide shipmentPaymentId={problem.manualRefundId} />
      )}
      {resolvesHere ? (
        <AdminPanel title="Resolver o problema" label="Resolver o problema">
          <MoneyResolve problem={problem} />
        </AdminPanel>
      ) : null}
      <ServerLogLinks problem={problem} />
      <TechnicalDetails problem={problem} />
    </>
  );
}

function ProblemBody({ problem }: { problem: ProblemDetail }) {
  return (
    <AdminPage
      back={BACK}
      title={
        <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="min-w-0 break-words">{problem.message}</span>
          <ProblemStatus problem={problem} />
        </span>
      }
      description={`${PROBLEM_AREA_LABELS[problem.area]} · ${PROBLEM_SERVICE_LABELS[problem.service]}`}
      actions={problemActions(problem)}
    >
      <AdminDetailLayout
        main={<ProblemMain problem={problem} />}
        aside={<ProblemAside problem={problem} />}
      />
    </AdminPage>
  );
}

function ProblemSkeleton() {
  return (
    <output className="admin-detail" aria-label="Carregando problema">
      <div className="admin-detail-aside">
        <Skeleton className="h-72 rounded-2xl" />
      </div>
      <div className="admin-detail-main">
        <Skeleton className="h-40 rounded-2xl" />
        <Skeleton className="h-64 rounded-2xl" />
      </div>
    </output>
  );
}

function ProblemPage() {
  const { problemId } = Route.useParams();
  const query = useQuery(problemQueryOptions(problemId));
  if (query.isSuccess) {
    return <ProblemBody problem={query.data} />;
  }
  return (
    <AdminPage back={BACK} title="Problema">
      {query.isPending ? <ProblemSkeleton /> : null}
      {query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : null}
    </AdminPage>
  );
}
