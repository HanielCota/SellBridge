import { describe, expect, it } from "vitest";
import {
  goalFieldText,
  knownGoals,
  readGoalField,
  REPORT_GOALS,
  reportGoalsInputSchema,
  type ReportGoalEntry,
} from "./report-goals";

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
    expect(readGoalField(definitionOf("margin"), "120").problem).toBe("Use de 0,01% a 100%");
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

describe("reportGoalsInputSchema", () => {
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
