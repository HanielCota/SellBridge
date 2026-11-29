import { describe, expect, it } from "vitest";
import { deletionConsequences, deletionIntro } from "./deletion-consequences";

describe("deletionConsequences", () => {
  it("tells a supplier what happens to its own account, not a reseller's", () => {
    const lines = deletionConsequences("supplier").join(" ");

    expect(deletionIntro("supplier")).toContain("conta de fornecedor");
    expect(lines).toContain("ficam sem estoque");
    expect(lines).not.toContain("assinatura");
    expect(lines).not.toContain("lojas são desconectadas");
  });

  it("keeps the reseller's plan and store consequences", () => {
    const lines = deletionConsequences("seller").join(" ");

    expect(deletionIntro("seller")).toContain("conta de revendedor");
    expect(lines).toContain("assinatura é cancelada");
    expect(lines).toContain("lojas são desconectadas");
  });
});
