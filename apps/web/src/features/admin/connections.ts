import type { AdminTone } from "@/components/admin-console/admin-tone";
import {
  MARKETPLACES,
  optionalParameter,
  withFallback,
  type StoreStatus,
} from "@sellbridge/shared/schemas";
import { storeHealth } from "@sellbridge/shared/store-attention";
import { z } from "zod";

/** The marketplaces with a card on the page, in the team's order of concern. */
export const PLATFORM_MARKETPLACES = ["shopee", "mercado_livre"] as const;
export type PlatformMarketplace = (typeof PLATFORM_MARKETPLACES)[number];

/** `/admin/conexoes`: the filters live in the URL, so a link shows the same list. */
export const connectionsSearchSchema = z.object({
  marketplace: optionalParameter(z.enum(MARKETPLACES)),
  problems: withFallback(z.union([z.boolean(), z.stringbool()]).default(false), false),
});
export type ConnectionsSearch = z.infer<typeof connectionsSearchSchema>;

export const connectionsPageRequestSchema = connectionsSearchSchema.extend({
  cursor: z.uuid().optional(),
});

/** SellBridge's link with a marketplace as a whole, in one word. */
export type PlatformHealth = "working" | "failing" | "down";

export const PLATFORM_HEALTH_STATUS: Readonly<
  Record<PlatformHealth, { label: string; tone: AdminTone }>
> = {
  working: { label: "Funcionando", tone: "success" },
  failing: { label: "Com falhas", tone: "warning" },
  down: { label: "Fora do ar", tone: "danger" },
};

/** The window the card counts failures in, and the one a success must fall in. */
export const PLATFORM_WINDOW_HOURS = 24;
const HOUR_MILLISECONDS = 60 * 60 * 1000;

export interface PlatformHealthInput {
  /** Both app credentials are set in the server configuration. */
  configured: boolean;
  lastSuccessfulSyncAt: Date | null;
  /** The marketplace read a call and refused what it asked: the calls still reach it. */
  lastRequestRefusedAt: Date | null;
  failureCount: number;
  storesNeedingReconnect: number;
}

/**
 * The overall badge of a marketplace card:
 * - "Fora do ar": the app credentials are missing, or calls failed in the window and none
 *   succeeded or was even read by the marketplace in it (nothing is getting through). A refusal
 *   about one seller's account or listing ("does not have me2 enabled") is the marketplace
 *   answering, and a quiet day has nothing to sync (07/12/2026);
 * - "Com falhas": some call failed in the window, or a store waits to be reconnected;
 * - "Funcionando": otherwise.
 */
export function assessPlatformHealth(input: PlatformHealthInput, now: Date): PlatformHealth {
  if (!input.configured) {
    return "down";
  }
  const windowStart = now.getTime() - PLATFORM_WINDOW_HOURS * HOUR_MILLISECONDS;
  const nothingReachedInWindow = [input.lastSuccessfulSyncAt, input.lastRequestRefusedAt].every(
    (date) => date === null || date.getTime() < windowStart,
  );
  if (input.failureCount > 0 && nothingReachedInWindow) {
    return "down";
  }
  if (input.failureCount > 0 || input.storesNeedingReconnect > 0) {
    return "failing";
  }
  return "working";
}

function plural(amount: number, one: string, many: string): string {
  return amount === 1 ? `1 ${one}` : `${amount.toLocaleString("pt-BR")} ${many}`;
}

/** Why the card shows its badge, in one line next to it, so the team never asks "why?". */
export function platformHealthReason(
  health: PlatformHealth,
  input: Omit<PlatformHealthInput, "lastSuccessfulSyncAt" | "lastRequestRefusedAt">,
): string {
  if (!input.configured) {
    return "Falta configurar o acesso do SellBridge no servidor.";
  }
  if (health === "down") {
    return `Nenhuma sincronização deu certo nas últimas ${PLATFORM_WINDOW_HOURS} horas, e houve falhas.`;
  }
  if (health === "working") {
    return `Nenhuma falha nas últimas ${PLATFORM_WINDOW_HOURS} horas.`;
  }
  const parts: string[] = [];
  if (input.failureCount > 0) {
    parts.push(plural(input.failureCount, "falha", "falhas"));
  }
  if (input.storesNeedingReconnect > 0) {
    parts.push(
      plural(input.storesNeedingReconnect, "loja precisa reconectar", "lojas precisam reconectar"),
    );
  }
  return `${parts.join(" e ")}.`;
}

/** The start of the failure window. */
export function platformWindowStart(now: Date): Date {
  return new Date(now.getTime() - PLATFORM_WINDOW_HOURS * HOUR_MILLISECONDS);
}

/** One store's connection in the four words of the team's list. */
export interface StoreConnectionState {
  label: string;
  tone: AdminTone;
  /** Counted at the top and kept by "Só com problema". */
  problem: boolean;
}

/**
 * Expired and failed access both wait on a reconnection; a connected store whose last token
 * refresh failed is retried by itself, so it reads as an error, not as a reconnection.
 */
export function storeConnectionState(store: {
  status: StoreStatus;
  lastError: string | null;
}): StoreConnectionState {
  const health = storeHealth(store);
  if (health === "connected") {
    return { label: "Conectada", tone: "success", problem: false };
  }
  if (health === "attention") {
    return { label: "Com erro", tone: "warning", problem: true };
  }
  if (health === "disconnected") {
    return { label: "Desconectada", tone: "neutral", problem: false };
  }
  return { label: "Precisa reconectar", tone: "danger", problem: true };
}
