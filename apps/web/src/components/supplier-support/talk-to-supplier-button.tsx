import { ShopIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";

/** "Falar com o fornecedor": the new-conversation form, already on this order and its store. */
export function TalkToSupplierButton({
  orderId,
  variant = "outline",
}: {
  orderId: string;
  variant?: "outline" | "default";
}) {
  return (
    <Button
      asChild
      variant={variant}
      className={variant === "default" ? "w-full shrink-0 sm:w-auto" : undefined}
    >
      <Link to="/suporte/fornecedores/novo" search={{ pedido: orderId }}>
        <Icon icon={ShopIcon} aria-hidden="true" />
        Falar com o fornecedor
      </Link>
    </Button>
  );
}
