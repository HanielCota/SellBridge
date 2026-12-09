import { BillIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { cn } from "@/lib/utils";

/**
 * The client's wording: the holder data goes on invoices and charges, so it must be right. The
 * address is the billing one, never the supplier's shipping.
 */
export function BillingNotice({ className }: { className?: string }) {
  return (
    <p
      className={cn(
        "flex items-start gap-2 rounded-2xl bg-muted/60 px-4 py-3 text-sm text-muted-foreground",
        className,
      )}
    >
      <Icon icon={BillIcon} className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      Usamos estes dados só para emitir notas fiscais e fazer cobranças. O endereço é o da cobrança:
      não tem relação com a entrega dos pedidos dos fornecedores. Confira se está tudo certo.
    </p>
  );
}
