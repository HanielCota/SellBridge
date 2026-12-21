import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

/**
 * In place of carrier and code: the marketplace label brings both. When shipping failed, the
 * reason and what to do take its place, with a way out for whoever has the printed label at hand.
 */
export function MarketplaceDispatchNote({
  source,
  trackingCode,
  error,
  onTypeByHand,
}: {
  /** "da Shopee", "do Mercado Livre". */
  source: string;
  trackingCode: string | null;
  error: string | null;
  onTypeByHand: () => void;
}) {
  if (error !== null) {
    return (
      <Alert variant="destructive">
        <AlertTitle>O pedido ainda não foi marcado como enviado</AlertTitle>
        <AlertDescription>
          <p>{error}</p>
          <p>Já tem a etiqueta em mãos? O código de rastreio está escrito nela.</p>
          <Button type="button" variant="outline" className="mt-2" onClick={onTypeByHand}>
            Digitar o código à mão
          </Button>
        </AlertDescription>
      </Alert>
    );
  }
  const code = trackingCode?.trim() ?? "";
  return (
    <p className="rounded-xl bg-muted p-3 text-sm">
      A transportadora e o código de rastreio vêm da etiqueta {source}. É só marcar como enviado.
      {code === "" ? null : (
        <>
          {" "}
          Código: <span className="font-medium">{code}</span>
        </>
      )}
    </p>
  );
}
