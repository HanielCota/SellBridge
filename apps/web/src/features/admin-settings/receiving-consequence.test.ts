import { describe, expect, it } from "vitest";
import { receivingConsequenceLines } from "./receiving-consequence";

const off = { requireReceivingAccount: false, paymentBeforePreparing: false };

describe("receivingConsequenceLines", () => {
  it("says how many suppliers leave the catalog when the account becomes required", () => {
    const lines = receivingConsequenceLines(
      { ...off, suppliersWithoutAccount: 7 },
      { ...off, requireReceivingAccount: true },
    );

    expect(lines[0]).toContain("7 fornecedores ainda não têm a conta aprovada");
  });

  it("says nothing when the choice is what is saved", () => {
    expect(receivingConsequenceLines({ ...off, suppliersWithoutAccount: 1 }, off)).toEqual([]);
  });
});
