import { CONNECTION_ERROR_MESSAGE } from "@/lib/errors";

const CONNECTION_FAILURE_PATTERN = /failed to fetch|networkerror|load failed/i;

/** What the reseller reads when the label could not be fetched: what happened, then what to do. */
export function labelFailure(error: unknown): { headline: string; nextStep: string } {
  const isConnectionFailure =
    error instanceof Error && error.name === "TypeError"
      ? CONNECTION_FAILURE_PATTERN.test(error.message)
      : false;
  return {
    headline: isConnectionFailure
      ? CONNECTION_ERROR_MESSAGE
      : "Não conseguimos trazer a etiqueta agora.",
    nextStep:
      "Envie o arquivo da etiqueta, ou toque em Continuar e digite o endereço. Em pedido ainda não pago, o Mercado Livre só libera o endereço completo depois do pagamento.",
  };
}
