import { Icon } from "@/components/icons/icon";
import { Store01Icon } from "@hugeicons/core-free-icons";
import type { adminListSuppliers } from "@/features/admin-suppliers/suppliers.functions";
import type { AdminSupplier, AdminSupplierListItem } from "@sellbridge/database/repositories";
import type { AdminSupplierListSearch } from "@sellbridge/shared/schemas";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { createServerColumnHelper, DataTable } from "@/components/data/data-table";
import { PaginationBar } from "@/components/data/pagination-bar";
import { SearchInput } from "@/components/data/search-input";
import { ToneStatus } from "@/components/data/tone-status";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { PageHeader } from "@/components/layout/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { adminSuppliersQueryOptions } from "@/features/admin-suppliers/suppliers.queries";
import { useUrlSearchQuery } from "@/hooks/use-url-search-query";
import { errorMessage } from "@/lib/errors";
import { EnterSupplierButton } from "./enter-supplier-button";
import { SupplierForm } from "./supplier-form";
import { ACTION_ICONS, CONTROL_HINTS } from "@/components/icons/action-icons";
import { Hint } from "@/components/ui/hint";
import { ApprovalQueueNotice } from "@/components/supplier-approval/approval-queue-notice";
import { supplierSituation } from "@/components/supplier-approval/supplier-situation";

/** A supplier with a panel login opens as the supplier; one without it orders only by link. */
function SupplierAccessCell({ supplier }: { supplier: AdminSupplier }) {
  if (supplier.organizationId === null) {
    return <ToneStatus tone="warning" label="Sem painel" />;
  }
  return <EnterSupplierButton supplier={supplier} />;
}

/** Whether the supplier can be paid through SellBridge (an approved Asaas account). */
function ReceivingStatus({ supplier }: { supplier: AdminSupplierListItem }) {
  if (supplier.receivingAccountApproved) {
    return <ToneStatus tone="success" label="Conta de recebimento aprovada" />;
  }
  return <ToneStatus tone="muted" label="Sem conta de recebimento" />;
}

const columnHelper = createServerColumnHelper<AdminSupplierListItem>();
const supplierColumns = columnHelper.columns([
  columnHelper.accessor("name", {
    header: "Fornecedor",
    cell: (information) => (
      <Link
        to="/admin/fornecedores/$supplierId"
        params={{ supplierId: information.row.original.id }}
        className="font-medium underline-offset-4 hover:underline"
      >
        {information.getValue()}
      </Link>
    ),
  }),
  columnHelper.accessor("niche", { header: "Nicho" }),
  columnHelper.accessor("city", {
    header: "Origem",
    cell: (information) => `${information.getValue()} - ${information.row.original.state}`,
  }),
  columnHelper.accessor("active", {
    header: "Situação",
    cell: (information) => <ToneStatus {...supplierSituation(information.row.original)} />,
  }),
  columnHelper.accessor("receivingAccountApproved", {
    header: "Recebimento",
    cell: (information) => <ReceivingStatus supplier={information.row.original} />,
  }),
  columnHelper.display({
    id: "account",
    header: "Acesso",
    cell: (information) => <SupplierAccessCell supplier={information.row.original} />,
  }),
]);

const CreateIcon = ACTION_ICONS.createProduct.icon;

interface SupplierIndexProps {
  search: AdminSupplierListSearch;
  onSearch: (query: string | undefined) => void;
  onPanelFilter: (panel: "none" | undefined) => void;
  onPageChange: (page: number) => void;
  onCreated: (supplierId: string) => void;
}

function SupplierTable({
  query,
  onPageChange,
}: {
  query: UseQueryResult<Awaited<ReturnType<typeof adminListSuppliers>>>;
  onPageChange: (page: number) => void;
}) {
  if (query.isPending) {
    return <Skeleton className="h-64 rounded-3xl" aria-label="Carregando fornecedores" />;
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  if (query.data.items.length === 0) {
    return (
      <EmptyState
        icon={Store01Icon}
        title="Nenhum fornecedor"
        description="Cadastre o primeiro fornecedor ou mude a busca."
      />
    );
  }
  return (
    <DataTable
      columns={supplierColumns}
      data={query.data.items}
      caption="Fornecedores da plataforma"
      getRowId={(row) => row.id}
      renderMobileRow={(row) => (
        <div className="flex items-start justify-between gap-3">
          <Link
            to="/admin/fornecedores/$supplierId"
            params={{ supplierId: row.id }}
            className="block min-w-0 flex-1 space-y-2"
          >
            <p className="font-medium">{row.name}</p>
            <p className="text-sm text-muted-foreground">
              {row.niche} · {row.city} - {row.state}
            </p>
            <ToneStatus {...supplierSituation(row)} />
            <ReceivingStatus supplier={row} />
          </Link>
          <SupplierAccessCell supplier={row} />
        </div>
      )}
      footer={
        <PaginationBar
          page={query.data.page}
          totalPages={query.data.totalPages}
          total={query.data.total}
          itemLabel={{ one: "fornecedor", other: "fornecedores" }}
          onPageChange={onPageChange}
        />
      }
    />
  );
}

/**
 * How many active suppliers still order only by link, and the way to list just them: the team
 * invites each one to the panel before the order link stops working.
 */
function WithoutPanelNotice({
  count,
  filtered,
  onPanelFilter,
}: {
  count: number;
  filtered: boolean;
  onPanelFilter: (panel: "none" | undefined) => void;
}) {
  if (count === 0 && !filtered) {
    return null;
  }
  const sentence =
    count === 1
      ? "1 fornecedor ativo ainda não tem acesso ao painel e recebe os pedidos só por link."
      : `${count} fornecedores ativos ainda não têm acesso ao painel e recebem os pedidos só por link.`;
  return (
    <Alert>
      <AlertDescription className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <span>
          {count === 0 ? "Todos os fornecedores ativos já têm acesso ao painel." : sentence}
        </span>
        <Button
          variant="outline"
          size="sm"
          onClick={() => onPanelFilter(filtered ? undefined : "none")}
        >
          {filtered ? "Ver todos os fornecedores" : "Ver só os sem painel"}
        </Button>
      </AlertDescription>
    </Alert>
  );
}

export function SupplierIndex({
  search,
  onSearch,
  onPanelFilter,
  onPageChange,
  onCreated,
}: SupplierIndexProps) {
  const [creating, setCreating] = useState(false);
  const query = useQuery(adminSuppliersQueryOptions(search));
  const { term, setTerm } = useUrlSearchQuery({ urlQuery: search.query, commitQuery: onSearch });
  return (
    <div className="space-y-6">
      <PageHeader
        title="Fornecedores"
        description="Cadastre fornecedores, regiões atendidas e produtos do catálogo."
        actions={
          <div className="flex flex-wrap gap-2">
            <Hint label={creating ? undefined : CONTROL_HINTS.createSupplier} openOnTap={false}>
              <Button onClick={() => setCreating((current) => !current)}>
                {creating ? null : <Icon icon={CreateIcon} aria-hidden="true" />}
                {creating ? "Fechar cadastro" : "Novo fornecedor"}
              </Button>
            </Hint>
          </div>
        }
      />
      <ApprovalQueueNotice />
      {creating ? <SupplierForm onSaved={(supplier) => onCreated(supplier.id)} /> : null}
      <SearchInput
        label="Buscar fornecedores"
        placeholder="Buscar por nome, nicho ou cidade"
        value={term}
        onValueChange={setTerm}
      />
      {query.data === undefined ? null : (
        <WithoutPanelNotice
          count={query.data.withoutPanelCount}
          filtered={search.panel === "none"}
          onPanelFilter={onPanelFilter}
        />
      )}
      <div aria-busy={query.isFetching}>
        <SupplierTable query={query} onPageChange={onPageChange} />
      </div>
    </div>
  );
}
