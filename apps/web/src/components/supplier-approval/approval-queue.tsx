import { CheckCircleIcon, SquareArrowRightUpIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import type { SupplierAwaitingTeam } from "@sellbridge/database/repositories";
import { formatCnpj } from "@sellbridge/shared/account-documents";
import {
  APPROVAL_TEAM_REASON_LABELS,
  type SupplierApprovalQueueSearch,
} from "@sellbridge/shared/supplier-approval";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { PaginationBar } from "@/components/data/pagination-bar";
import { SmartDate } from "@/components/data/smart-date";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { CopyButton } from "@/components/integrations/copy-button";
import { AdminFacts, AdminPanel, AdminRows, AdminStatus } from "@/components/admin-console";
import { SupplierAreaPage } from "@/components/admin-suppliers/supplier-area-page";
import { Skeleton } from "@/components/ui/skeleton";
import {
  supplierApprovalCountQueryOptions,
  supplierApprovalQueueQueryOptions,
} from "@/features/supplier-approval/approval.queries";
import { errorMessage } from "@/lib/errors";
import { ApprovalDecision } from "./approval-decision";

/** The Receita's own page, where the team checks a CNPJ the public query could not settle. */
export const RECEITA_CNPJ_PAGE =
  "https://solucoes.receita.fazenda.gov.br/Servicos/cnpjreva/Cnpjreva_Solicitacao.asp";

function receitaLine(supplier: SupplierAwaitingTeam): string {
  if (supplier.receitaLegalName === null) {
    return "Sem resposta da Receita";
  }
  const status = supplier.registrationStatus === null ? "" : ` (${supplier.registrationStatus})`;
  return `${supplier.receitaLegalName}${status}`;
}

function supplierFacts(supplier: SupplierAwaitingTeam) {
  return [
    {
      key: "cnpj",
      label: "CNPJ",
      value: supplier.cnpj === null ? "Não informado" : formatCnpj(supplier.cnpj),
    },
    {
      key: "typed",
      label: "Razão social informada",
      value: supplier.typedLegalName ?? "Não informada",
    },
    { key: "receita", label: "Na Receita", value: receitaLine(supplier) },
  ];
}

function CheckOnReceita({ cnpj }: { cnpj: string | null }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      {cnpj === null ? null : <CopyButton value={cnpj} label="Copiar CNPJ" />}
      <a
        href={RECEITA_CNPJ_PAGE}
        target="_blank"
        rel="noreferrer"
        className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium underline underline-offset-4"
      >
        Conferir no site da Receita
        <Icon icon={SquareArrowRightUpIcon} aria-hidden="true" className="size-4" />
      </a>
    </div>
  );
}

/** One sign-up: who, why the check stopped, what the Receita says, then the decision. */
function QueueItem({ supplier }: { supplier: SupplierAwaitingTeam }) {
  return (
    <li className="grid gap-4 px-5 py-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-0.5">
          <Link
            to="/admin/fornecedores/$supplierId"
            params={{ supplierId: supplier.supplierId }}
            className="font-semibold underline-offset-4 hover:underline"
          >
            {supplier.name}
          </Link>
          <p className="text-footnote text-muted-foreground">
            Na fila desde <SmartDate date={supplier.waitingSince} />
          </p>
        </div>
        <AdminStatus tone="warning" label={APPROVAL_TEAM_REASON_LABELS[supplier.teamReason]} />
      </div>
      <AdminFacts facts={supplierFacts(supplier)} columns={3} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ApprovalDecision supplierId={supplier.supplierId} supplierName={supplier.name} quiet />
        <CheckOnReceita cnpj={supplier.cnpj} />
      </div>
    </li>
  );
}

interface ApprovalQueueProps {
  readonly search: SupplierApprovalQueueSearch;
  readonly onPageChange: (page: number) => void;
}

function QueueBody({ search, onPageChange }: ApprovalQueueProps) {
  const query = useQuery(supplierApprovalQueueQueryOptions(search));
  if (query.isPending) {
    return (
      <div className="p-5">
        <Skeleton className="h-64 rounded-xl" aria-label="Carregando fornecedores em análise" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <div className="p-4">
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  if (query.data.items.length === 0) {
    return (
      <EmptyState
        bare
        icon={CheckCircleIcon}
        title="Nenhum fornecedor esperando análise"
        description="Os novos cadastros que precisarem de você aparecem aqui."
      />
    );
  }
  return (
    <div aria-busy={query.isFetching}>
      <AdminRows label="Fornecedores em análise, do mais antigo ao mais novo">
        {query.data.items.map((supplier) => (
          <QueueItem key={supplier.supplierId} supplier={supplier} />
        ))}
      </AdminRows>
      <div className="border-t border-border px-5 py-3">
        <PaginationBar
          page={query.data.page}
          totalPages={query.data.totalPages}
          total={query.data.total}
          itemLabel={{ one: "fornecedor", other: "fornecedores" }}
          onPageChange={onPageChange}
        />
      </div>
    </div>
  );
}

/**
 * Suppliers who signed up alone and that the automatic check could not approve (CNPJ not
 * active, another legal name, the query down for an hour), oldest first.
 */
export function ApprovalQueue(props: ApprovalQueueProps) {
  const count = useQuery(supplierApprovalCountQueryOptions());
  return (
    <SupplierAreaPage view="approval">
      <AdminPanel
        title="Cadastros em análise"
        description="Do mais antigo ao mais novo."
        {...(count.data === undefined ? {} : { count: count.data })}
        flush
      >
        <QueueBody {...props} />
      </AdminPanel>
    </SupplierAreaPage>
  );
}
