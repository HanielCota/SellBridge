import { CONNECTION_ERROR_MESSAGE, errorMessage } from "@/lib/errors";

/** What the reseller reads when the label could not be fetched: what happened, then what to do. */
export function labelFailure(error: unknown): { headline: string; nextStep: string } {
  const isConnectionFailure = errorMessage(error) === CONNECTION_ERROR_MESSAGE;
  return {
    headline: isConnectionFailure
      ? CONNECTION_ERROR_MESSAGE
      : "Não conseguimos trazer a etiqueta agora.",
    nextStep:
      "Envie o arquivo da etiqueta, ou toque em Continuar e digite o endereço. Em pedido ainda não pago, o Mercado Livre só libera o endereço completo depois do pagamento.",
  };
}
