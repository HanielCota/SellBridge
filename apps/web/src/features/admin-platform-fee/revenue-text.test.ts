import { describe, expect, it } from "vitest";
import { calendarDay, freeLimitSituation, planName, subscriberSituation } from "./revenue-text";

describe("revenue texts", () => {
  it("names a plan as resellers see it, and keeps an unknown id as is", () => {
    expect([planName("start"), planName("legacy")]).toEqual(["Start", "legacy"]);
  });

  it("writes a day as dd/mm/aaaa and a dash when there is none", () => {
    expect([calendarDay("2026-11-05"), calendarDay(null)]).toEqual(["05/11/2026", "—"]);
  });

  it("calls a late subscriber late even when it also cancelled", () => {
    const situation = subscriberSituation({
      status: "past_due",
      cancelAtPeriodEnd: true,
      periodEnd: new Date("2026-12-20T03:00:00Z"),
    });

    expect(situation).toEqual({ label: "Mensalidade atrasada", tone: "danger" });
  });

  it("gives the day a cancelled subscription ends", () => {
    const situation = subscriberSituation({
      status: "active",
      cancelAtPeriodEnd: true,
      periodEnd: new Date("2026-12-20T15:00:00Z"),
    });

    expect(situation).toEqual({ label: "Cancela em 20/12/2026", tone: "warning" });
  });

  it("calls an active subscriber up to date", () => {
    const situation = subscriberSituation({
      status: "active",
      cancelAtPeriodEnd: false,
      periodEnd: null,
    });

    expect(situation).toEqual({ label: "Em dia", tone: "success" });
  });

  it("counts the free sales left before the limit", () => {
    expect(freeLimitSituation(16)).toEqual({
      label: "Usou 16 de 20",
      tone: "warning",
      detail: "Faltam 4 vendas grátis.",
    });
    expect(freeLimitSituation(19).detail).toBe("Falta 1 venda grátis.");
  });

  it("says a reseller past the free sales must subscribe to sell", () => {
    expect(freeLimitSituation(20)).toEqual({
      label: "Usou as 20 grátis",
      tone: "danger",
      detail: "Só volta a vender depois de assinar um plano.",
    });
  });
});
