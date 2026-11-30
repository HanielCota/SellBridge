import { describe, expect, it } from "vitest";
import {
  goalConflicts,
  goalFieldText,
  knownGoals,
  readGoalField,
  REPORT_GOALS,
  reportGoalsInputSchema,
  type ReportGoalEntry,
} from "./report-goals";

/** The currency formatter puts a no-break space after "R$". */
const MONEY_SPACE = "\u00a0";

function definitionOf(metric: string): ReportGoalEntry {
  const definition = REPORT_GOALS.find((item) => item.metric === metric);
  if (definition === undefined) {
    throw new Error(`No goal ${metric}`);
  }
  return definition;
}

describe("readGoalField", () => {
  it("treats an empty field as no goal", () => {
    expect(readGoalField(definitionOf("revenue"), "   ")).toEqual({ goal: null, problem: null });
  });

  it("reads money in reais as cents", () => {
    expect(readGoalField(definitionOf("revenue"), "20.000,50").goal).toEqual({
      metric: "revenue",
      value: 2_000_050,
    });
  });

  it("reads a percentage with a comma as basis points", () => {
    expect(readGoalField(definitionOf("cancelled"), "2,5").goal).toEqual({
      metric: "cancelled",
      value: 250,
    });
  });

  it("accepts a zero ceiling for a problem to keep low", () => {
    expect(readGoalField(definitionOf("returned"), "0").goal).toEqual({
      metric: "returned",
      value: 0,
    });
  });

  it("refuses a zero floor, which every month would meet", () => {
    expect(readGoalField(definitionOf("orders"), "0").problem).toBe("Use de 1 a 1.000.000 vendas");
  });

  it("refuses a percentage above 100", () => {
    expect(readGoalField(definitionOf("margin"), "120").problem).toBe(
      "Use de 0,01% a 99,99%: a margem nunca chega a 100%, sempre há o custo do produto",
    );
  });

  it("says how to type the number when it is not one", () => {
    expect(readGoalField(definitionOf("orders"), "12,5").problem).toBe(
      "Digite só números, por exemplo 100",
    );
    expect(readGoalField(definitionOf("profit"), "-10").problem).toBe(
      "Use de R$ 0,01 a R$ 9.999.999,99",
    );
  });
});

describe("goalFieldText", () => {
  it("shows a saved goal the way it was typed", () => {
    expect(goalFieldText("cents", 2_000_050)).toBe("20.000,50");
    expect(goalFieldText("rate", 250)).toBe("2,5");
    expect(goalFieldText("count", 100)).toBe("100");
  });
});

describe("goals that make no sense", () => {
  it("refuses a 100% margin, since the product always costs something", () => {
    expect(readGoalField(definitionOf("margin"), "100").goal).toBeNull();
    expect(readGoalField(definitionOf("margin"), "99,99").goal).toEqual({
      metric: "margin",
      value: 9999,
    });
  });

  it("refuses a 100% ceiling, which every month meets", () => {
    expect(readGoalField(definitionOf("cancelled"), "100").problem).toBe(
      "Use de 0% a 99,99%: no máximo 100% vale para qualquer mês",
    );
  });

  it("refuses a profit goal equal to or above the revenue goal", () => {
    const conflicts = goalConflicts([
      { metric: "revenue", value: 1_000_000 },
      { metric: "profit", value: 1_000_000 },
    ]);

    expect(conflicts.get("profit")).toBe(
      `O lucro sai da receita: use menos que a meta de receita (R$${MONEY_SPACE}10.000,00)`,
    );
  });

  it("refuses an average ticket above the revenue goal", () => {
    const conflicts = goalConflicts([
      { metric: "revenue", value: 50_000 },
      { metric: "ticket", value: 50_001 },
    ]);

    expect(conflicts.get("ticket")).toBe(
      `Uma venda não passa da receita do mês: use até R$${MONEY_SPACE}500,00`,
    );
  });

  it("accepts goals that fit together", () => {
    const conflicts = goalConflicts([
      { metric: "revenue", value: 2_000_000 },
      { metric: "profit", value: 400_000 },
      { metric: "ticket", value: 8_000 },
    ]);

    expect(conflicts.size).toBe(0);
  });

  it("has nothing to compare without a revenue goal", () => {
    expect(goalConflicts([{ metric: "profit", value: 999_999_999 }]).size).toBe(0);
  });
});

describe("reportGoalsInputSchema", () => {
  it("refuses goals that contradict each other", () => {
    const input = {
      goals: [
        { metric: "revenue", value: 100_000 },
        { metric: "profit", value: 200_000 },
      ],
    };

    expect(reportGoalsInputSchema.safeParse(input).success).toBe(false);
  });

  it("refuses the same indicator twice", () => {
    const input = {
      goals: [
        { metric: "orders", value: 10 },
        { metric: "orders", value: 20 },
      ],
    };

    expect(reportGoalsInputSchema.safeParse(input).success).toBe(false);
  });

  it("refuses a value outside the indicator's range", () => {
    expect(
      reportGoalsInputSchema.safeParse({ goals: [{ metric: "margin", value: 10_001 }] }).success,
    ).toBe(false);
  });
});

describe("knownGoals", () => {
  it("drops stored goals the report no longer offers", () => {
    expect(
      knownGoals([
        { metric: "orders", value: 10 },
        { metric: "retired", value: 5 },
      ]),
    ).toEqual([{ metric: "orders", value: 10 }]);
  });
});
