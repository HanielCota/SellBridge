import { describe, expect, it } from "vitest";
import {
  isKnownProblemEvent,
  problemReportText,
  problemTitle,
  sortProblemsForTriage,
} from "./problem-titles";

describe("problemTitle", () => {
  it("uses the plain sentence of a known event", () => {
    const title = problemTitle({ event: "asaas.refund_refused", message: "refund refused: 400" });

    expect(title).toBe("O Asaas recusou uma devolução ao revendedor");
  });

  it("tells one customer's e-mail limit apart from the whole site's", () => {
    const person = problemTitle({ event: "email.recipient_daily_cap_reached", message: "" });
    const site = problemTitle({ event: "email.daily_cap_reached", message: "" });

    expect(person).toBe("Um cliente parou de receber e-mails hoje");
    expect(site).toBe("O limite diário de e-mails do site acabou");
  });

  it("says plainly that no new cover is accepted while the cover check is down", () => {
    const title = problemTitle({ event: "listing_ai.cover_check_unavailable", message: "" });

    expect(title).toBe("A IA que confere as capas falhou: sem ela, nenhuma capa nova é aceita");
  });

  it("falls back to the logged message for an unknown event", () => {
    const title = problemTitle({ event: "something.new", message: "Algo novo falhou" });

    expect(title).toBe("Algo novo falhou");
  });
});

describe("isKnownProblemEvent", () => {
  it("knows every warning of the Loja Pronta automatic flow", () => {
    const events = [
      "partner_accounts.cpf_notice_failed",
      "partner_accounts.discard_failed",
      "partner_accounts.holder_cpf_in_use",
      "partner_accounts.support_without_ticket",
      "partner_shopee.connect_failed",
      "partner_shopee.connect_error",
      "partner_webhooks.bookkeeping_failed",
      "partner_webhooks.attempt_failed",
      "store_setup.automatic_attributes_failed",
      "store_setup.automatic_questions_failed",
      "store_setup.progress_failed",
      "partner_demo.refused_in_production",
    ];

    const known = events.filter((event) => isKnownProblemEvent(event));

    expect(known).toEqual(events);
  });

  it("does not treat inherited object keys as known events", () => {
    expect(isKnownProblemEvent("toString")).toBe(false);
    expect(isKnownProblemEvent("worker.error")).toBe(true);
  });
});

describe("sortProblemsForTriage", () => {
  it("puts money problems first and keeps the server order otherwise", () => {
    const problems = [
      { id: "a", event: "email.send_failed" },
      { id: "b", event: "asaas.refund_refused" },
      { id: "c", event: "worker.error" },
      { id: "d", event: "mercado_pago.refund_refused" },
    ];

    const sorted = sortProblemsForTriage(problems);

    expect(sorted.map((problem) => problem.id)).toEqual(["b", "d", "a", "c"]);
    expect(problems[0]?.id).toBe("a");
  });
});

describe("problemReportText", () => {
  it("lists the event, service, message, count and both moments", () => {
    const text = problemReportText({
      id: "p1",
      event: "worker.error",
      service: "worker",
      message: "boom",
      occurrences: 3,
      firstSeenAt: new Date("2026-11-30T01:19:00Z"),
      lastSeenAt: new Date("2026-11-30T01:20:00Z"),
    });

    expect(text).toContain("Evento: worker.error (worker)");
    expect(text).toContain("Vezes: 3");
    expect(text).toContain("Última: 2026-11-30T01:20:00.000Z");
  });
});
