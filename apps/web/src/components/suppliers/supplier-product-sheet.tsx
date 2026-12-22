import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import {
  CatalogProductSheet,
  SheetPublishButton,
  SheetSoldOut,
} from "@/components/catalog/catalog-product-sheet";
import { ACTION_ICONS } from "@/components/icons/action-icons";
import { Icon } from "@/components/icons/icon";
import { Button } from "@/components/ui/button";
import type { SaleChannels } from "@/features/listings/profit";
import { supplierProductAction } from "@/features/suppliers/sell-product";
import { useSellSupplierProduct } from "@/features/suppliers/use-sell-supplier-product";
import { SellProductStoreStep, type SellProductStore } from "./sell-product-store-step";
import type { SupplierCatalogProduct } from "./supplier-product-card";

const StoresIcon = ACTION_ICONS.stores.icon;
const SELL_LABEL = "Vender este produto";

/** "returned" is the details again after "Voltar", with the focus back on the sell button. */
type SheetStep = "details" | "store" | "returned";

function SellButton({ focusOnMount, onClick }: { focusOnMount: boolean; onClick: () => void }) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusOnMount) {
      buttonRef.current?.focus();
    }
  }, [focusOnMount]);
  return (
    <Button ref={buttonRef} className="w-full sm:w-auto" onClick={onClick}>
      <Icon icon={StoresIcon} weight="bold" aria-hidden="true" />
      {SELL_LABEL}
    </Button>
  );
}

/** With no store to choose from, the same path as the page's "Vender os produtos dele". */
function ConnectStoreLink({ supplierId }: { supplierId: string }) {
  return (
    <Button asChild className="w-full sm:w-auto">
      <Link to="/lojas" search={{ fornecedor: supplierId }} hash="adicionar-loja">
        <Icon icon={StoresIcon} weight="bold" aria-hidden="true" />
        {SELL_LABEL}
      </Link>
    </Button>
  );
}

interface SupplierProductSheetProps {
  /** The card whose window is open; null keeps it closed. */
  readonly product: SupplierCatalogProduct | null;
  readonly canPublish: boolean;
  /** Every store of the account that could start selling this supplier. */
  readonly stores: readonly SellProductStore[];
  readonly channels: SaleChannels;
  /** Its colours and sizes are loading for the publish window. */
  readonly opening: boolean;
  readonly onClose: () => void;
  readonly onPublishModel: (product: SupplierCatalogProduct) => void;
}

function SheetFooterAction({
  product,
  canPublish,
  stores,
  opening,
  onPublishModel,
  focusSell,
  onSell,
}: Omit<SupplierProductSheetProps, "product" | "channels" | "onClose"> & {
  product: SupplierCatalogProduct;
  focusSell: boolean;
  onSell: () => void;
}) {
  const action = supplierProductAction(product, { canPublish, storeCount: stores.length });
  if (action === "sold-out") {
    return <SheetSoldOut />;
  }
  if (action === "publish") {
    return (
      <SheetPublishButton
        product={product}
        opening={opening}
        onPublishModel={() => onPublishModel(product)}
      />
    );
  }
  return (
    <div className="flex w-full flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-muted-foreground">
        Este fornecedor ainda não está em nenhuma loja sua.
      </p>
      {action === "connect-store" ? (
        <ConnectStoreLink supplierId={product.supplierId} />
      ) : (
        <SellButton focusOnMount={focusSell} onClick={onSell} />
      )}
    </div>
  );
}

/**
 * The Catálogo's product window on the supplier's page. When no store of hers sells the supplier,
 * its button asks which one should, adds it there and opens the Catálogo on this product.
 */
export function SupplierProductSheet({
  product,
  channels,
  onClose,
  ...footer
}: SupplierProductSheetProps) {
  const [step, setStep] = useState<SheetStep>("details");
  const sell = useSellSupplierProduct();

  function close() {
    // Closed half-way, she would be taken to the Catálogo without asking for it any more.
    if (sell.isPending) {
      return;
    }
    setStep("details");
    sell.reset();
    onClose();
  }

  function backToDetails() {
    sell.reset();
    setStep("returned");
  }

  return (
    <CatalogProductSheet
      product={product}
      channels={channels}
      onOpenChange={(open) => (open ? undefined : close())}
      action={
        product === null ? null : (
          <SheetFooterAction
            {...footer}
            product={product}
            focusSell={step === "returned"}
            onSell={() => setStep("store")}
          />
        )
      }
      step={
        product === null || step !== "store" ? null : (
          <SellProductStoreStep
            stores={footer.stores}
            isAdding={sell.isPending}
            error={sell.error}
            onStoreChange={sell.reset}
            onBack={backToDetails}
            onConfirm={(storeId) => sell.mutate({ product, storeId })}
          />
        )
      }
    />
  );
}
