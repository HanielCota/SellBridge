import { Icon } from "@/components/icons/icon";
import { CheckCircleIcon } from "@/components/icons/solar";
import { Alert, AlertDescription } from "@/components/ui/alert";

/**
 * She came from a supplier's product and the supplier just entered one of her stores: says so,
 * and offers the rest of its products, since the list shows only the one she clicked.
 */
export function SupplierAddedNotice({
  storeName,
  canPublish,
  onShowAll,
}: {
  storeName: string;
  /** The store is connected (one waiting to reconnect cannot publish) and the product is not in it. */
  canPublish: boolean;
  onShowAll: () => void;
}) {
  return (
    <Alert className="border-emerald-500/30 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200">
      <Icon icon={CheckCircleIcon} aria-hidden="true" />
      <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-1 text-current">
        <span>
          Fornecedor adicionado a {storeName}.
          {canPublish ? " Agora é só publicar o produto." : null}
        </span>
        <button
          type="button"
          onClick={onShowAll}
          className="min-h-11 cursor-pointer rounded-sm text-left font-medium underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:min-h-6"
        >
          Ver todos os produtos deste fornecedor
        </button>
      </AlertDescription>
    </Alert>
  );
}
