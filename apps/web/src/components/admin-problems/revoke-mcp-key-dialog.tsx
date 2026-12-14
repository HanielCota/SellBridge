import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { useRevokeMcpKey } from "@/features/admin-mcp/mcp-keys.queries";

/** Confirms revoking a key, saying what stops working; open while `mcpKey` is set. */
export function RevokeMcpKeyDialog({
  mcpKey,
  onClose,
}: {
  mcpKey: { id: string; name: string } | null;
  onClose: () => void;
}) {
  const mutation = useRevokeMcpKey(onClose);
  return (
    <ConfirmDialog
      open={mcpKey !== null}
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={`Revogar a chave “${mcpKey?.name ?? ""}”?`}
      description="O Claude que usa esta chave para de ler os Problemas na hora, e isso não pode ser desfeito. Para voltar, crie uma chave nova e troque no Claude."
      confirmLabel="Revogar chave"
      pendingLabel="Revogando…"
      destructive
      isPending={mutation.isPending}
      onConfirm={() => {
        if (mcpKey === null) {
          return;
        }
        mutation.mutate(mcpKey.id);
      }}
    />
  );
}
