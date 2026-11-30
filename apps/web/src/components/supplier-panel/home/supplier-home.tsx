import { AddIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import type { SupplierAttentionTarget } from "@sellbridge/shared/supplier-panel-attention";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/feedback/error-state";
import { PageHeader } from "@/components/layout/page-header";
import { supplierHomeQueryOptions } from "@/features/supplier-panel/home/home.queries";
import {
  usePanelStoreClosed,
  usePanelSupplierActive,
  usePanelSupplierCanAddProducts,
} from "@/features/supplier-panel/use-panel-supplier";
import { PanelNotice } from "@/components/supplier-panel/panel-notice";
import { StoreOpenSwitch } from "@/components/supplier-panel/store/store-open-switch";
import { HomeQueue, HomeQueueSkeleton } from "./home-queue";
import { DraftProductsNotice } from "./draft-products-notice";
import { TeamNoticesCard } from "./team-notices-card";
import { SupplierSalesOverview } from "./supplier-sales-overview";
import type { SupplierSalesSearch } from "@/features/supplier-panel/sales/sales-search";
import { SectionBoundary } from "@/components/feedback/section-boundary";

interface SupplierHomeProps {
  supplierId: string;
  search: SupplierSalesSearch;
  onSearchChange: (patch: Partial<SupplierSalesSearch>) => void;
  hrefFor: (target: SupplierAttentionTarget) => string;
}

/**
 * The store switch and the one main action. Products, the spreadsheet import and the brand are in
 * the menu, so the header no longer repeats them (it took several rows on a phone).
 */
function SupplierHeaderActions({ supplierId, active }: { supplierId: string; active: boolean }) {
  const closed = usePanelStoreClosed();
  const addsProducts = usePanelSupplierCanAddProducts();
  return (
    <>
      {/* The team's switch-off outranks the store: only the team brings that account back. */}
      {active ? <StoreOpenSwitch supplierId={supplierId} closed={closed} /> : null}
      {/* A switched-off or refused supplier adds no products. */}
      {addsProducts ? (
        <Button asChild>
          <Link to="/fornecedor/painel/produtos" search={{ product: "novo" }}>
            <Icon icon={AddIcon} aria-hidden="true" />
            Cadastrar produto
          </Link>
        </Button>
      ) : null}
    </>
  );
}

/**
 * "Início" of the supplier panel, one list first (Mercado Livre's "Vendas", Shopee's "Lista de
 * tarefas"): the account's health on top, then what waits for the accept, what is under way and
 * what to fix in the catalog, each with the product photo, in a single card.
 */
export function SupplierHome(props: SupplierHomeProps) {
  const { supplierId, hrefFor } = props;
  const query = useQuery(supplierHomeQueryOptions(supplierId));
  const active = usePanelSupplierActive();
  const header = (
    <PageHeader
      title="Painel do fornecedor"
      {...(query.data === undefined ? {} : { description: query.data.supplierName })}
      actions={<SupplierHeaderActions supplierId={supplierId} active={active} />}
    />
  );
  return (
    <div className="space-y-8">
      {header}
      <PanelNotice />
      <SectionBoundary section="team-notices">
        <TeamNoticesCard supplierId={supplierId} active={active} />
      </SectionBoundary>
      <DraftProductsNotice
        count={query.data?.draftProducts ?? 0}
        draftsHref={hrefFor({ area: "catalog", filter: "draft" })}
      />
      {query.isError && query.data === undefined ? (
        <ErrorState
          message="Não foi possível carregar as ações pendentes."
          onRetry={() => void query.refetch()}
        />
      ) : query.data === undefined ? (
        <HomeQueueSkeleton />
      ) : (
        <SectionBoundary section="queue">
          <HomeQueue supplierId={supplierId} data={query.data} hrefFor={hrefFor} active={active} />
        </SectionBoundary>
      )}
      <section aria-label="Vendas do fornecedor" className="space-y-6">
        <h2 className="section-title">Suas vendas</h2>
        <SectionBoundary section="sales">
          <SupplierSalesOverview {...props} />
        </SectionBoundary>
      </section>
    </div>
  );
}
