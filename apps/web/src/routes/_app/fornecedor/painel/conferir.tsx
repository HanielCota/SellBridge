import { createFileRoute } from "@tanstack/react-router";
import { ArrowLeftIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { PageHeader } from "@/components/layout/page-header";
import { PanelNotice } from "@/components/supplier-panel/panel-notice";
import { ScanCheck } from "@/components/supplier-panel/orders/scan-check";
import { Button } from "@/components/ui/button";
import { SUPPLIER_PANEL_BASE_PATH } from "@/features/supplier-panel/home/attention-links";
import { usePanelSupplierId } from "@/features/supplier-panel/use-panel-supplier";
import { useTabProfileLink } from "@/lib/tab-profile";

export const Route = createFileRoute("/_app/fornecedor/painel/conferir")({
  head: () => ({ meta: [{ title: "Conferir com leitor | Painel do fornecedor" }] }),
  component: SupplierScanPage,
});

function SupplierScanPage() {
  const supplierId = usePanelSupplierId();
  const profileLink = useTabProfileLink();
  return (
    <div className="space-y-8">
      <PageHeader
        title="Conferir com leitor"
        description="Leia a etiqueta de cada pacote para marcar a separação ou o despacho."
        back={
          // Same look as BackLink, with a plain href so the tab's profile stays in the address.
          <Button asChild variant="ghost" size="sm" className="-ml-3 w-fit print:hidden">
            <a href={profileLink(`${SUPPLIER_PANEL_BASE_PATH}/pedidos`)}>
              <Icon icon={ArrowLeftIcon} aria-hidden="true" />
              Voltar aos pedidos
            </a>
          </Button>
        }
      />
      <PanelNotice />
      <ScanCheck supplierId={supplierId} />
    </div>
  );
}
