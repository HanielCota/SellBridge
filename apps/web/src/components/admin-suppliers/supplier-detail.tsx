import type { AdminSupplier, SupplierSellerStore } from "@sellbridge/database/repositories";
import type { AdminSupplierSearch } from "@sellbridge/shared/schemas";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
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
import {
  AdminDetailSkeleton,
  AdminTabsSkeleton,
} from "@/components/admin-console/admin-detail-skeleton";
import {
  adminSetSupplierActive,
  type adminGetSupplier,
} from "@/features/admin-suppliers/suppliers.functions";
import { adminSupplierQueryOptions } from "@/features/admin-suppliers/suppliers.queries";
import { supplierFlagsQueryOptions } from "@/features/admin-suppliers/supplier-flags.queries";
import type { SupplierSection } from "@/features/admin-suppliers/supplier-sections";
import { useCatalogAction } from "@/features/admin-suppliers/use-catalog-action";
import { catalogStatusMessage } from "@/features/admin-suppliers/catalog-status";
import { errorMessage } from "@/lib/errors";
import { ProductCsvImport } from "./product-csv-import";
import { ProductList } from "./product-list";
import { SupplierForm } from "./supplier-form";
import { SupplierFlagsSection } from "./supplier-flags-section";
import { supplierSituation } from "@/components/supplier-approval/supplier-situation";
import { SupplierOverview } from "./supplier-overview";
import { SupplierRecordTabs } from "./supplier-record-tabs";
import { SupplierReviewsSection } from "./supplier-reviews-section";
import { sellersSummary, SupplierSellers } from "./supplier-sellers";
import { CONTROL_HINTS } from "@/components/icons/action-icons";
import { Hint } from "@/components/ui/hint";

const BACK: AdminBack = { to: "/admin/fornecedores", label: "Fornecedores" };

/** What deactivating does, with the reach the supplier has today. */
function deactivationImpact(sellers: readonly SupplierSellerStore[]): string {
  const reach =
    sellers.length === 0
      ? "Nenhuma loja vende este fornecedor agora."
      : `${sellersSummary(sellers)} vendem este fornecedor: os anúncios dele nessas lojas ficam pausados, e os revendedores recebem uma notificação.`;
  return `${reach} Os produtos saem do catálogo e os pedidos existentes continuam.`;
}

function toggleLabel(active: boolean, isSaving: boolean): string {
  if (isSaving) {
    return "Salvando…";
  }
  return active ? "Desativar fornecedor" : "Ativar fornecedor";
}

/** The on/off switch of the record; deactivating asks first, with the impact on resellers. */
function SupplierActiveToggle({
  supplier,
  sellers,
}: {
  supplier: AdminSupplier;
  sellers: readonly SupplierSellerStore[];
}) {
  const [confirming, setConfirming] = useState(false);
  const setActive = useCatalogAction(
    adminSetSupplierActive,
    (result) => catalogStatusMessage("Fornecedor", result),
    () => setConfirming(false),
  );
  return (
    <>
      <Hint
        label={supplier.active ? CONTROL_HINTS.deactivateSupplier : undefined}
        openOnTap={false}
      >
        <Button
          variant={supplier.active ? "destructive" : "secondary"}
          disabled={setActive.isPending}
          onClick={() => {
            if (supplier.active) {
              setConfirming(true);
              return;
            }
            setActive.mutate({ data: { supplierId: supplier.id, active: true } });
          }}
        >
          {toggleLabel(supplier.active, setActive.isPending && !confirming)}
        </Button>
      </Hint>
      <ConfirmDialog
        open={confirming}
        onOpenChange={(open) => (open ? undefined : setConfirming(false))}
        title={`Desativar ${supplier.name}?`}
        description={deactivationImpact(sellers)}
        confirmLabel="Desativar fornecedor"
        pendingLabel="Desativando…"
        destructive
        isPending={setActive.isPending}
        onConfirm={() => setActive.mutate({ data: { supplierId: supplier.id, active: false } })}
      />
    </>
  );
}

function hours(value: number): string {
  return `${value.toLocaleString("pt-BR")} h`;
}

function summaryFacts(
  supplier: AdminSupplier,
  sellers: readonly SupplierSellerStore[],
): AdminFact[] {
  const panel =
    supplier.organizationId === null ? (
      <AdminStatus tone="warning" label="Sem painel" />
    ) : (
      <AdminStatus tone="success" label="Com painel" />
    );
  return [
    { key: "niche", label: "Nicho", value: supplier.niche },
    { key: "origin", label: "Envia de", value: `${supplier.city} - ${supplier.state}` },
    { key: "panel", label: "Acesso ao painel", value: panel },
    {
      key: "email",
      label: "E-mail para pedidos",
      value: supplier.contactEmail ?? <span className="text-muted-foreground">Não informado</span>,
    },
    { key: "accept", label: "Prazo para aceitar", value: hours(supplier.acceptWithinHours) },
    { key: "dispatch", label: "Prazo para despachar", value: hours(supplier.dispatchWithinHours) },
    {
      key: "reach",
      label: "Vendido por",
      value: sellers.length === 0 ? "Nenhuma loja ainda" : sellersSummary(sellers),
    },
  ];
}

function SupplierTitle({ supplier }: { supplier: AdminSupplier }) {
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {supplier.name}
      <AdminStatus {...supplierSituation(supplier)} />
    </span>
  );
}

type SupplierDetailData = Awaited<ReturnType<typeof adminGetSupplier>>;

interface SupplierDetailProps {
  supplierId: string;
  section: SupplierSection;
  search: AdminSupplierSearch;
  onSearch: (query: string | undefined) => void;
  onPageChange: (page: number) => void;
}

type SupplierSectionProps = Omit<SupplierDetailProps, "supplierId" | "section"> & {
  detail: SupplierDetailData;
};

/** The catalog; the spreadsheet import opens on demand above it, as a quieter action. */
function SupplierProducts({ detail, search, onSearch, onPageChange }: SupplierSectionProps) {
  const [importing, setImporting] = useState(false);
  const { supplier, categories } = detail;
  return (
    <>
      {importing ? (
        <div id="supplier-product-import">
          <ProductCsvImport supplierId={supplier.id} categories={categories} />
        </div>
      ) : null}
      <ProductList
        supplierId={supplier.id}
        categories={categories}
        search={search}
        onSearch={onSearch}
        onPageChange={onPageChange}
        secondaryAction={
          <Button
            size="sm"
            variant="outline"
            aria-expanded={importing}
            aria-controls={importing ? "supplier-product-import" : undefined}
            onClick={() => setImporting((open) => !open)}
          >
            {importing ? "Fechar importação" : "Importar planilha"}
          </Button>
        }
      />
    </>
  );
}

/** One job per section: the overview holds only what needs the team now. */
function SupplierSectionContent({
  section,
  ...props
}: SupplierSectionProps & { section: SupplierSection }) {
  const { supplier } = props.detail;
  if (section === "produtos") {
    return <SupplierProducts {...props} />;
  }
  if (section === "revendedores") {
    return <SupplierSellers stores={props.detail.sellers} />;
  }
  if (section === "avaliacoes") {
    return <SupplierReviewsSection supplierId={supplier.id} />;
  }
  if (section === "advertencias") {
    return <SupplierFlagsSection supplierId={supplier.id} />;
  }
  if (section === "dados") {
    return (
      <AdminPanel
        title="Dados do fornecedor"
        description="Cidade e UF dizem de onde o fornecedor envia."
      >
        <SupplierForm key={supplier.id} detail={props.detail} />
      </AdminPanel>
    );
  }
  return <SupplierOverview supplier={supplier} />;
}

/** Tab counts from data this page already holds; the flags count waits for their own query. */
function useSectionCounts(supplierId: string, sellers: readonly SupplierSellerStore[]) {
  const flags = useQuery({ ...supplierFlagsQueryOptions(supplierId), enabled: false });
  return {
    revendedores: new Set(sellers.map((store) => store.tenantId)).size,
    ...(flags.data === undefined ? {} : { advertencias: flags.data.activeCount }),
  };
}

function SupplierRecord({
  supplierId,
  section,
  detail,
  ...handlers
}: SupplierDetailProps & { detail: SupplierDetailData }) {
  const { supplier, sellers } = detail;
  const counts = useSectionCounts(supplierId, sellers);
  return (
    <AdminPage
      back={BACK}
      title={<SupplierTitle supplier={supplier} />}
      actions={<SupplierActiveToggle supplier={supplier} sellers={sellers} />}
      tabs={
        <SupplierRecordTabs
          supplierId={supplierId}
          current={section}
          search={handlers.search}
          counts={counts}
        />
      }
    >
      <AdminDetailLayout
        aside={
          <AdminPanel title="Resumo">
            <AdminFacts facts={summaryFacts(supplier, sellers)} />
          </AdminPanel>
        }
        main={<SupplierSectionContent section={section} detail={detail} {...handlers} />}
      />
    </AdminPage>
  );
}

/** A supplier's record for the team: one section at a time, its key facts in the side rail. */
export function SupplierDetail(props: SupplierDetailProps) {
  const query = useQuery(adminSupplierQueryOptions(props.supplierId));
  if (query.isPending) {
    return (
      <AdminPage back={BACK} title="Fornecedor" tabs={<AdminTabsSkeleton />}>
        <AdminDetailSkeleton label="Carregando fornecedor" />
      </AdminPage>
    );
  }
  if (query.isError) {
    return (
      <AdminPage back={BACK} title="Fornecedor">
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </AdminPage>
    );
  }
  return <SupplierRecord {...props} detail={query.data} />;
}
