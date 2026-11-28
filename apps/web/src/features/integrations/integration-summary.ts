import type { ApiKeyStatus } from "@/features/public-api/api-keys";
import type { ResellerBlingStatus } from "@/features/reseller-bling/reseller-bling.server";

/** How one integration stands, as its tile on the Integrações overview says it. */
export interface IntegrationSummary {
  readonly tone: "success" | "warning" | "muted";
  readonly label: string;
}

const BLING_SUMMARIES: Readonly<
  Record<Exclude<ResellerBlingStatus, "unavailable">, IntegrationSummary>
> = {
  connected: { tone: "success", label: "Conectado" },
  expired: { tone: "warning", label: "Precisa reconectar" },
  not_connected: { tone: "muted", label: "Não conectado" },
  not_company: { tone: "warning", label: "Falta o CNPJ" },
};

export function blingSummary(
  status: Exclude<ResellerBlingStatus, "unavailable">,
): IntegrationSummary {
  return BLING_SUMMARIES[status];
}

export function apiKeysSummary(apiKeys: readonly { status: ApiKeyStatus }[]): IntegrationSummary {
  const activeCount = apiKeys.filter((apiKey) => apiKey.status === "active").length;
  if (activeCount === 0) {
    return { tone: "muted", label: "Nenhuma chave ativa" };
  }
  if (activeCount === 1) {
    return { tone: "success", label: "1 chave ativa" };
  }
  return { tone: "success", label: `${activeCount} chaves ativas` };
}

interface EndpointForSummary {
  readonly disabledAt: Date | null;
  /** Newest first, as the endpoints query returns them. */
  readonly recentDeliveries: readonly { status: "pending" | "succeeded" | "failed" }[];
}

function lastDeliveryFailed(endpoint: EndpointForSummary): boolean {
  const latest = endpoint.recentDeliveries.at(0);
  return latest !== undefined && latest.status === "failed";
}

export function webhooksSummary(endpoints: readonly EndpointForSummary[]): IntegrationSummary {
  if (endpoints.length === 0) {
    return { tone: "muted", label: "Nenhum cadastrado" };
  }
  const enabled = endpoints.filter((endpoint) => endpoint.disabledAt === null);
  if (enabled.length === 0) {
    return { tone: "muted", label: "Todos desativados" };
  }
  if (enabled.some(lastDeliveryFailed)) {
    return { tone: "warning", label: "Entrega com falha" };
  }
  if (enabled.length === 1) {
    return { tone: "success", label: "1 ativo" };
  }
  return { tone: "success", label: `${enabled.length} ativos` };
}
