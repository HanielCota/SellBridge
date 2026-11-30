import { Icon } from "@/components/icons/icon";
import { ShopIcon } from "@/components/icons/solar";
import type { adminListSuppliers } from "@/features/admin-suppliers/suppliers.functions";
import type { AdminSupplier, AdminSupplierListItem } from "@sellbridge/database/repositories";
import type { AdminSupplierListSearch } from "@sellbridge/shared/schemas";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { AdminPanel, AdminStatus } from "@/components/admin-console";
import { createServerColumnHelper, DataTable } from "@/components/data/data-table";
import { FilterPanel, ListToolbar } from "@/components/data/list-toolbar";
import {
  supplierFilterGroups,
  supplierFilterPatch,
} from "@/features/admin-suppliers/supplier-filters";
import { PaginationBar } from "@/components/data/pagination-bar";
import { SearchInput } from "@/components/data/search-input";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { adminSuppliersQueryOptions } from "@/features/admin-suppliers/suppliers.queries";
import { useUrlSearchQuery } from "@/hooks/use-url-search-query";
import { errorMessage } from "@/lib/errors";
import { EnterSupplierButton } from "./enter-supplier-button";
import { SupplierAreaPage } from "./supplier-area-page";
import { SupplierForm } from "./supplier-form";
import { ACTION_ICONS, CONTROL_HINTS } from "@/components/icons/action-icons";
import { Hint } from "@/components/ui/hint";
import { supplierSituation } from "@/components/supplier-approval/supplier-situation";

type SupplierPage = Awaited<ReturnType<typeof adminListSuppliers>>;

/** A supplier with a panel login opens as the supplier; one without it orders only by link. */
function SupplierAccessCell({ supplier }: { supplier: AdminSupplier }) {
  if (supplier.organizationId === null) {
    return <AdminStatus tone="warning" label="Sem painel" />;
  }
  return <EnterSupplierButton supplier={supplier} />;
}

/** Whether the supplier can be paid through SellBridge (an approved Asaas account). */
function ReceivingStatus({ supplier }: { supplier: AdminSupplierListItem }) {
  if (supplier.receivingAccountApproved) {
    return <AdminStatus tone="success" label="Conta aprovada" />;
  }
  return <AdminStatus tone="neutral" label="Sem conta" />;
}

function SupplierName({ supplier }: { supplier: AdminSupplierListItem }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <Link
        to="/admin/fornecedores/$supplierId"
        params={{ supplierId: supplier.id }}
        className="font-medium underline-offset-4 hover:underline"
      >
        {supplier.name}
      </Link>
      <p className="text-footnote text-muted-foreground">
        {supplier.niche} · {supplier.city} - {supplier.state}
      </p>
    </div>
  );
}

const columnHelper = createServerColumnHelper<AdminSupplierListItem>();
const supplierColumns = columnHelper.columns([
  columnHelper.accessor("name", {
    header: "Fornecedor",
    cell: (information) => <SupplierName supplier={information.row.original} />,
  }),
  columnHelper.accessor("active", {
    header: "Situação",
    cell: (information) => <AdminStatus {...supplierSituation(information.row.original)} />,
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

function MobileSupplierRow({ row }: { row: AdminSupplierListItem }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0 flex-1 space-y-2">
        <SupplierName supplier={row} />
        <div className="flex flex-wrap gap-1.5">
          <AdminStatus {...supplierSituation(row)} />
          <ReceivingStatus supplier={row} />
        </div>
      </div>
      <SupplierAccessCell supplier={row} />
    </div>
  );
}

function SupplierEmpty({ withoutPanel, searching }: { withoutPanel: boolean; searching: boolean }) {
  if (searching) {
    return (
      <EmptyState
        bare
        icon={ShopIcon}
        title="Nenhum fornecedor com essa busca ou esses filtros"
        description="Busque por outro nome, nicho ou cidade, ou toque em Limpar nos Filtros."
      />
    );
  }
  if (withoutPanel) {
    return (
      <EmptyState
        bare
        icon={ShopIcon}
        title="Todos os fornecedores ativos já têm acesso ao painel"
        description="Nenhum fornecedor recebe os pedidos só por link."
      />
    );
  }
  return (
    <EmptyState
      bare
      icon={ShopIcon}
      title="Nenhum fornecedor"
      description="Cadastre o primeiro fornecedor em Novo fornecedor."
    />
  );
}

function SupplierTable({
  query,
  search,
  onPageChange,
}: {
  query: UseQueryResult<SupplierPage>;
  search: AdminSupplierListSearch;
  onPageChange: (page: number) => void;
}) {
  if (query.isPending) {
    return (
      <div className="p-5">
        <Skeleton className="h-64 rounded-xl" aria-label="Carregando fornecedores" />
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
      <SupplierEmpty
        withoutPanel={search.panel === "none"}
        searching={
          (search.query ?? "") !== "" ||
          [search.situacao, search.recebimento, search.uf, search.nicho].some(
            (value) => value !== undefined,
          ) ||
          search.panel === "has"
        }
      />
    );
  }
  return (
    <DataTable
      columns={supplierColumns}
      data={query.data.items}
      caption="Fornecedores da plataforma"
      getRowId={(row) => row.id}
      bare
      renderMobileRow={(row) => <MobileSupplierRow row={row} />}
      footer={
        <PaginationBar
          page={query.data.page}
          totalPages={query.data.totalPages}
          total={query.data.total}
          onPageChange={onPageChange}
        />
      }
    />
  );
}

/** "Novo fornecedor" opens the form right under the control row; the same button closes it. */
function CreateSupplierButton({ creating, onToggle }: { creating: boolean; onToggle: () => void }) {
  return (
    <Hint label={creating ? undefined : CONTROL_HINTS.createSupplier} openOnTap={false}>
      <Button onClick={onToggle} variant={creating ? "secondary" : "default"}>
        {creating ? null : <Icon icon={CreateIcon} aria-hidden="true" />}
        {creating ? "Fechar cadastro" : "Novo fornecedor"}
      </Button>
    </Hint>
  );
}

interface SupplierIndexProps {
  search: AdminSupplierListSearch;
  onSearch: (query: string | undefined) => void;
  onPageChange: (page: number) => void;
  /** What "Filtros" applied, already back on the first page. */
  onFilter: (patch: ReturnType<typeof supplierFilterPatch>) => void;
  onCreated: (supplierId: string) => void;
}

export function SupplierIndex({
  search,
  onSearch,
  onPageChange,
  onFilter,
  onCreated,
}: SupplierIndexProps) {
  const [creating, setCreating] = useState(false);
  const query = useQuery(adminSuppliersQueryOptions(search));
  const { term, setTerm } = useUrlSearchQuery({ urlQuery: search.query, commitQuery: onSearch });
  const withoutPanel = search.panel === "none";
  return (
    <SupplierAreaPage
      view={withoutPanel ? "no-panel" : "all"}
      {...(query.data === undefined ? {} : { withoutPanel: query.data.withoutPanelCount })}
    >
      <ListToolbar
        search={
          <SearchInput
            label="Buscar fornecedores"
            placeholder="Buscar por nome, nicho ou cidade"
            className="w-full"
            value={term}
            onValueChange={setTerm}
          />
        }
        action={
          <CreateSupplierButton
            creating={creating}
            onToggle={() => setCreating((current) => !current)}
          />
        }
      >
        <FilterPanel
          groups={supplierFilterGroups(search, query.data?.filterOptions)}
          onApply={({ groups }) => onFilter(supplierFilterPatch(groups))}
        />
      </ListToolbar>
      {creating ? (
        <AdminPanel
          title="Novo fornecedor"
          description="Cidade e UF dizem de onde o fornecedor envia."
        >
          <SupplierForm onSaved={(supplier) => onCreated(supplier.id)} />
        </AdminPanel>
      ) : null}
      <AdminPanel label="Lista de fornecedores" flush>
        <div aria-busy={query.isFetching}>
          <SupplierTable query={query} search={search} onPageChange={onPageChange} />
        </div>
      </AdminPanel>
    </SupplierAreaPage>
  );
}
