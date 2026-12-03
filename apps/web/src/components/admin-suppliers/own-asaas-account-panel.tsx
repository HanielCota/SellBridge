import { useQuery } from "@tanstack/react-query";
import { AdminPanel } from "@/components/admin-console";
import { Badge } from "@/components/ui/badge";
import { ownAsaasAccountViewQueryOptions } from "@/features/supplier-payments/asaas.queries";
import { formatAbsoluteTime } from "@/lib/relative-time";

/** Why SellBridge stopped charging through the account, in the team's words. */
const PROBLEMS: Readonly<Record<string, string>> = {
  key_refused:
    "O Asaas recusou a chave que o fornecedor colou (apagada, desativada ou expirada). Ele vê o pedido de reconectar em Recebimentos.",
};

/**
 * On the supplier's record, when it receives through its own Asaas account: whether it is
 * connected. The key was checked with Asaas when the supplier pasted it, so nothing waits on the
 * team here.
 */
export function OwnAsaasAccountPanel({ supplierId }: { supplierId: string }) {
  const query = useQuery(ownAsaasAccountViewQueryOptions(supplierId));
  const account = query.data;
  if (account === undefined || account === null) {
    return null;
  }
  const problem = account.problem === null ? null : (PROBLEMS[account.problem] ?? account.problem);
  return (
    <AdminPanel
      title="Conta própria no Asaas"
      description="O CNPJ deste fornecedor já tinha conta no Asaas. As cobranças saem nessa conta, com os 4% do SellBridge no split e sem o dinheiro ficar guardado até a entrega."
    >
      <div className="grid gap-3">
        <Badge variant={account.connected ? "default" : "destructive"}>
          {account.connected ? "Conectada" : "Precisa reconectar"}
        </Badge>
        {account.connectedAt === null ? null : (
          <p className="text-sm text-muted-foreground">
            Conectada em {formatAbsoluteTime(new Date(account.connectedAt))}
          </p>
        )}
        {problem === null ? null : <p className="text-sm">{problem}</p>}
      </div>
    </AdminPanel>
  );
}
