import { describe, expect, it } from "vitest";
import {
  assessPlatformHealth,
  connectionsSearchSchema,
  platformHealthReason,
  storeConnectionState,
  storeNoticeState,
  type PlatformHealthInput,
} from "./connections";
import { failureText } from "./connection-failures";

const NOW = new Date("2026-12-03T15:00:00Z");
const ONE_HOUR_AGO = new Date("2026-12-03T14:00:00Z");
const TWO_DAYS_AGO = new Date("2026-12-01T15:00:00Z");

const healthy: PlatformHealthInput = {
  configured: true,
  lastSuccessfulSyncAt: ONE_HOUR_AGO,
  lastRequestRefusedAt: null,
  failureCount: 0,
  storesNeedingReconnect: 0,
};

describe("assessPlatformHealth", () => {
  it("is working when set up, synced in the window and nothing failed", () => {
    expect(assessPlatformHealth(healthy, NOW)).toBe("working");
  });

  it("is down when the app credentials are missing", () => {
    expect(assessPlatformHealth({ ...healthy, configured: false }, NOW)).toBe("down");
  });

  it("is down when calls failed and none succeeded in the last 24 hours", () => {
    const input = { ...healthy, failureCount: 3, lastSuccessfulSyncAt: TWO_DAYS_AGO };

    expect(assessPlatformHealth(input, NOW)).toBe("down");
  });

  it("is down when calls failed and nothing ever synced", () => {
    const input = { ...healthy, failureCount: 1, lastSuccessfulSyncAt: null };

    expect(assessPlatformHealth(input, NOW)).toBe("down");
  });

  it("has failures, not down, when the marketplace refused a seller's request on a day without syncs", () => {
    const input = {
      ...healthy,
      failureCount: 142,
      lastSuccessfulSyncAt: TWO_DAYS_AGO,
      lastRequestRefusedAt: ONE_HOUR_AGO,
    };

    expect(assessPlatformHealth(input, NOW)).toBe("failing");
  });

  it("is down when the only refusal the marketplace read is older than the window", () => {
    const input = {
      ...healthy,
      failureCount: 3,
      lastSuccessfulSyncAt: TWO_DAYS_AGO,
      lastRequestRefusedAt: TWO_DAYS_AGO,
    };

    expect(assessPlatformHealth(input, NOW)).toBe("down");
  });

  it("has failures when some calls failed but others went through", () => {
    expect(assessPlatformHealth({ ...healthy, failureCount: 2 }, NOW)).toBe("failing");
  });

  it("has failures when a store waits to be reconnected", () => {
    expect(assessPlatformHealth({ ...healthy, storesNeedingReconnect: 1 }, NOW)).toBe("failing");
  });

  it("keeps working without failures even if no sync happened lately", () => {
    const input = { ...healthy, lastSuccessfulSyncAt: TWO_DAYS_AGO };

    expect(assessPlatformHealth(input, NOW)).toBe("working");
  });
});

describe("platformHealthReason", () => {
  const counts = { configured: true, failureCount: 0, storesNeedingReconnect: 0 };

  it("names the missing setup first", () => {
    expect(platformHealthReason("down", { ...counts, configured: false })).toBe(
      "Falta configurar o acesso do SellBridge no servidor.",
    );
  });

  it("says nothing got through when down with failures", () => {
    expect(platformHealthReason("down", { ...counts, failureCount: 4 })).toBe(
      "Nenhuma sincronização deu certo nas últimas 24 horas, e houve falhas.",
    );
  });

  it("counts failures and stores to reconnect when failing", () => {
    const reason = platformHealthReason("failing", {
      ...counts,
      failureCount: 1500,
      storesNeedingReconnect: 1,
    });

    expect(reason).toBe("1.500 falhas e 1 loja precisa reconectar.");
  });

  it("says no failure when working", () => {
    expect(platformHealthReason("working", counts)).toBe("Nenhuma falha nas últimas 24 horas.");
  });
});

describe("storeConnectionState", () => {
  it.each([
    [{ status: "connected", lastError: null }, "Conectada", false],
    [{ status: "connected", lastError: "  " }, "Conectada", false],
    [{ status: "connected", lastError: "Tempo esgotado" }, "Com erro", true],
    [{ status: "expired", lastError: null }, "Precisa reconectar", true],
    [{ status: "error", lastError: "Acesso negado" }, "Precisa reconectar", true],
    [{ status: "disconnected", lastError: null }, "Desconectada", false],
  ] as const)("reads %o as %s", (store, label, problem) => {
    const state = storeConnectionState(store);

    expect(state.label).toBe(label);
    expect(state.problem).toBe(problem);
  });
});

describe("connectionsSearchSchema", () => {
  it("lists every marketplace and every store by default", () => {
    expect(connectionsSearchSchema.parse({})).toEqual({ problems: false });
  });

  it("reads the problems switch from the URL", () => {
    const search = connectionsSearchSchema.parse({ marketplace: "shopee", problems: "true" });

    expect(search).toEqual({ marketplace: "shopee", problems: true });
  });

  it("falls back to every store on an unreadable switch or marketplace", () => {
    const search = connectionsSearchSchema.parse({ marketplace: "amazon", problems: "talvez" });

    expect(search).toEqual({ problems: false });
  });
});

describe("failureText", () => {
  const seen = { count: 1, lastSeenAt: NOW };

  it("keeps a problem's own reason", () => {
    const group = { ...seen, code: null, message: "Anúncio bloqueado pela Shopee" };

    expect(failureText("shopee", group)).toBe("Anúncio bloqueado pela Shopee");
  });

  it("explains a known Shopee refusal in Portuguese", () => {
    const group = { ...seen, code: "error_rate_limit", message: "too many requests" };

    expect(failureText("shopee", group)).toContain("A Shopee pediu para esperar");
  });

  it("quotes an unknown Shopee refusal with its code", () => {
    const group = { ...seen, code: "error_param", message: "Item status error" };

    expect(failureText("shopee", group)).toBe(
      `A Shopee recusou este anúncio, e tentar de novo sem mudar nada não resolve. Chame o suporte: a equipe vê o motivo exato da Shopee e te diz o que mudar. A Shopee disse: "Item status error" (código error_param).`,
    );
  });

  it("quotes a Mercado Livre refusal with its code", () => {
    const group = { ...seen, code: "validation_error", message: "Invalid price" };

    expect(failureText("mercado_livre", group)).toBe(
      'O Mercado Livre recusou a operação e disse: "Invalid price" (código validation_error).',
    );
  });
});

describe("storeNoticeState", () => {
  const quiet = { lastWebhookAt: null, lastOrderAt: null, lastOrderWithoutNoticeAt: null };

  it("says no sales yet for a store that never sold, instead of a missing notice", () => {
    expect(storeNoticeState(quiet)).toEqual({ kind: "no_sales" });
  });

  it("shows the last notice of a store whose sales came by notice", () => {
    const store = { ...quiet, lastWebhookAt: ONE_HOUR_AGO, lastOrderAt: ONE_HOUR_AGO };

    expect(storeNoticeState(store)).toEqual({ kind: "notice", at: ONE_HOUR_AGO });
  });

  it("flags a sale the check brought when no notice came after it", () => {
    const store = {
      lastWebhookAt: TWO_DAYS_AGO,
      lastOrderAt: ONE_HOUR_AGO,
      lastOrderWithoutNoticeAt: ONE_HOUR_AGO,
    };

    expect(storeNoticeState(store)).toEqual({
      kind: "missed",
      at: ONE_HOUR_AGO,
      lastNoticeAt: TWO_DAYS_AGO,
    });
  });

  it("flags a store that sold but never got any notice", () => {
    const store = { ...quiet, lastOrderAt: ONE_HOUR_AGO, lastOrderWithoutNoticeAt: ONE_HOUR_AGO };

    expect(storeNoticeState(store)).toMatchObject({ kind: "missed", lastNoticeAt: null });
  });

  it("shows the notice again once one arrived after the missed sale", () => {
    const store = {
      lastWebhookAt: ONE_HOUR_AGO,
      lastOrderAt: ONE_HOUR_AGO,
      lastOrderWithoutNoticeAt: TWO_DAYS_AGO,
    };

    expect(storeNoticeState(store)).toEqual({ kind: "notice", at: ONE_HOUR_AGO });
  });

  it("keeps saying the notice never came for a store whose sales are older than the window", () => {
    expect(storeNoticeState({ ...quiet, lastOrderAt: TWO_DAYS_AGO })).toEqual({ kind: "never" });
  });
});
