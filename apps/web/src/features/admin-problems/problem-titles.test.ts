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

  it("falls back to the logged message for an unknown event", () => {
    const title = problemTitle({ event: "something.new", message: "Algo novo falhou" });

    expect(title).toBe("Algo novo falhou");
  });
});

describe("isKnownProblemEvent", () => {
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
