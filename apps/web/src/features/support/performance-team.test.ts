import type { AgentPerformance } from "@sellbridge/shared/support-performance";
import { describe, expect, it } from "vitest";
import {
  loadNow,
  peopleBySituation,
  personFacts,
  personReason,
  resolvedRanking,
} from "./performance-team";

function agent(overrides: Partial<AgentPerformance>): AgentPerformance {
  return {
    id: "ana",
    name: "Ana Ribeiro",
    role: "agent",
    joinedAt: "2026-04-01T12:00:00.000Z",
    onProbation: false,
    standing: "on_par",
    resolved: { current: 10, previous: 8 },
    activeDays: 8,
    resolvedPerActiveDay: 1.25,
    firstResponseMinutes: 60,
    onTime: { value: 0.95, sample: 10 },
    noReopen: { value: 0.9, sample: 10 },
    expectedNoReopen: 0.9,
    rating: { value: 4.6, sample: 5 },
    openNow: 0,
    overdueNow: 0,
    oldestAwaitingMinutes: null,
    lastReplyAt: null,
    replies: 20,
    resolvedSeries: [],
    subjects: [],
    lowRatings: [],
    ...overrides,
  };
}

describe("personReason", () => {
  it("tells how long the one late ticket has waited", () => {
    const reason = personReason(
      agent({ standing: "overdue", overdueNow: 1, oldestAwaitingMinutes: 30 * 60 }),
    );

    expect(reason).toBe("Tem um chamado esperando resposta há 30 h.");
  });

  it("compares how often tickets come back with what the subjects predict", () => {
    const reason = personReason(
      agent({
        standing: "needs_support",
        noReopen: { value: 0.75, sample: 12 },
        expectedNoReopen: 0.875,
      }),
    );

    expect(reason).toBe(
      "1 em cada 4 chamados resolvidos volta. Nesses assuntos, o normal seria 1 em cada 8.",
    );
  });

  it("names the on-time rate when it fell under the minimum", () => {
    const reason = personReason(
      agent({ standing: "needs_support", onTime: { value: 0.7, sample: 10 } }),
    );

    expect(reason).toBe("Respondeu no prazo 70% das primeiras vezes; o mínimo é 80%.");
  });

  it("says nobody came back when every resolved ticket stayed solved", () => {
    const reason = personReason(
      agent({ standing: "above_team", noReopen: { value: 1, sample: 23 } }),
    );

    expect(reason).toBe("Nenhum chamado resolvido voltou.");
  });

  it("says the person resolved nothing in the period", () => {
    const reason = personReason(
      agent({ standing: "too_few", resolved: { current: 0, previous: 0 } }),
    );

    expect(reason).toBe("Não resolveu chamados neste período.");
  });
});

describe("personFacts", () => {
  it("marks the reopen rate red when it falls well under the expected one", () => {
    const facts = personFacts(
      agent({
        standing: "needs_support",
        noReopen: { value: 0.75, sample: 12 },
        expectedNoReopen: 0.87,
      }),
    );

    expect(facts[3]).toEqual({
      label: "Não voltaram",
      value: "75%",
      note: "o esperado era 87%",
      tone: "bad",
    });
  });

  it("shows a dash and no color without resolved tickets", () => {
    const facts = personFacts(agent({ standing: "too_few", noReopen: { value: null, sample: 0 } }));

    expect(facts[3]).toEqual({
      label: "Não voltaram",
      value: "—",
      note: "sem resolvidos",
      tone: "neutral",
    });
  });
});

describe("resolvedRanking", () => {
  it("draws the longest bar first and the team average on the same scale", () => {
    const ranking = resolvedRanking(
      [
        agent({ id: "a", name: "Camila", resolved: { current: 12, previous: 0 } }),
        agent({ id: "b", name: "Ana", resolved: { current: 24, previous: 0 } }),
        agent({ id: "c", name: "Admin", resolved: { current: 0, previous: 0 } }),
      ],
      18,
    );

    expect(ranking.bars.map((bar) => [bar.name, bar.share])).toEqual([
      ["Ana", 1],
      ["Camila", 0.5],
    ]);
    expect(ranking.averageShare).toBe(0.75);
    expect(ranking.idleNames).toEqual(["Admin"]);
  });
});

describe("peopleBySituation", () => {
  it("puts late tickets first and people who resolved nothing last", () => {
    const people = peopleBySituation([
      agent({ id: "idle", standing: "too_few", resolved: { current: 0, previous: 0 } }),
      agent({ id: "good", standing: "above_team" }),
      agent({ id: "late", standing: "overdue" }),
      agent({ id: "help", standing: "needs_support" }),
    ]);

    expect(people.map((person) => person.id)).toEqual(["late", "help", "good", "idle"]);
  });
});

describe("loadNow", () => {
  it("counts the late tickets nobody has", () => {
    const rows = loadNow({
      team: [],
      queue: { open: 3, waiting: 3, overdue: 2, unassigned: 3, unassignedOverdue: 2 },
    });

    expect(rows).toEqual([{ id: null, name: "Sem responsável", open: 3, overdue: 2 }]);
  });
});
