import { describe, expect, it } from "vitest";
import { apiKeysSummary, blingSummary, webhooksSummary } from "./integration-summary";

describe("blingSummary", () => {
  it("asks to reconnect when the Bling grant expired", () => {
    expect(blingSummary("expired")).toEqual({ tone: "warning", label: "Precisa reconectar" });
  });
});

describe("apiKeysSummary", () => {
  it("counts only active keys", () => {
    expect(
      apiKeysSummary([{ status: "active" }, { status: "revoked" }, { status: "expired" }]),
    ).toEqual({ tone: "success", label: "1 chave ativa" });
  });

  it("says no key is active when all are revoked", () => {
    expect(apiKeysSummary([{ status: "revoked" }])).toEqual({
      tone: "muted",
      label: "Nenhuma chave ativa",
    });
  });

  it("uses the plural for several active keys", () => {
    expect(apiKeysSummary([{ status: "active" }, { status: "active" }]).label).toBe(
      "2 chaves ativas",
    );
  });
});

describe("webhooksSummary", () => {
  it("says none is registered for an empty list", () => {
    expect(webhooksSummary([]).label).toBe("Nenhum cadastrado");
  });

  it("warns when the latest delivery of an enabled endpoint failed", () => {
    const summary = webhooksSummary([
      { disabledAt: null, recentDeliveries: [{ status: "failed" }, { status: "succeeded" }] },
    ]);
    expect(summary).toEqual({ tone: "warning", label: "Entrega com falha" });
  });

  it("ignores an older failure once a later delivery succeeded", () => {
    const summary = webhooksSummary([
      { disabledAt: null, recentDeliveries: [{ status: "succeeded" }, { status: "failed" }] },
      { disabledAt: null, recentDeliveries: [] },
    ]);
    expect(summary).toEqual({ tone: "success", label: "2 ativos" });
  });

  it("ignores failures of disabled endpoints", () => {
    const summary = webhooksSummary([
      { disabledAt: new Date(), recentDeliveries: [{ status: "failed" }] },
    ]);
    expect(summary).toEqual({ tone: "muted", label: "Todos desativados" });
  });
});
