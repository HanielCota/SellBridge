import { Store01Icon } from "@hugeicons/core-free-icons";
import { Icon } from "@/components/icons/icon";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";

/** "Falar com o fornecedor": the new-conversation form, already on this order and its store. */
export function TalkToSupplierButton({ orderId }: { orderId: string }) {
  return (
    <Button asChild variant="outline">
      <Link to="/suporte/fornecedores/novo" search={{ pedido: orderId }}>
        <Icon icon={Store01Icon} aria-hidden="true" />
        Falar com o fornecedor
      </Link>
    </Button>
  );
}
