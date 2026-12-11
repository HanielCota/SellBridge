import { describe, expect, it } from "vitest";
import { planLooseSetupGroups, type LooseProduct } from "./loose-setup-groups";

const category = "c0000000-0000-4000-8000-000000000001";

function product(id: string, title: string, sku: string, stock = 10): LooseProduct {
  return { id, title, sku, categoryId: category, stock };
}

const azul36 = product("a36", "CHINELO KN SLIN - AZUL 36", "017-CHI-KN-SLI-AZU-36");
const azul37 = product("a37", "CHINELO KN SLIN - AZUL 37", "017-CHI-KN-SLI-AZU-37");
const azul38 = product("a38", "CHINELO KN SLIN - AZUL 38", "017-CHI-KN-SLI-AZU-38");
const bolsa = product("bolsa", "BOLSA DE PRAIA PALHA", "028-BOL-PRA");

describe("planLooseSetupGroups", () => {
  it("joins a planned size with its siblings in stock", () => {
    const plan = planLooseSetupGroups(["a36"], [azul36, azul37, azul38, bolsa], 0);
    const group = plan.groups.get("a36");
    expect(group?.title).toBe("CHINELO KN SLIN");
    expect(group?.members.map(({ productId }) => productId)).toEqual(["a36", "a37", "a38"]);
    expect(group?.members.map(({ size }) => size)).toEqual(["36", "37", "38"]);
    expect(plan.followers.size).toBe(0);
  });

  it("leaves out siblings without stock", () => {
    const plan = planLooseSetupGroups(["a36"], [azul36, azul37, { ...azul38, stock: 0 }], 0);
    expect(plan.groups.get("a36")?.members.map(({ productId }) => productId)).toEqual([
      "a36",
      "a37",
    ]);
  });

  it("publishes a group once when two planned products are sizes of it", () => {
    const plan = planLooseSetupGroups(["a37", "a36"], [azul36, azul37], 0);
    expect([...plan.groups.keys()]).toEqual(["a37"]);
    expect(plan.followers.get("a36")).toBe("a37");
  });

  it("keeps a product with no siblings alone", () => {
    const plan = planLooseSetupGroups(["bolsa"], [azul36, azul37, bolsa], 0);
    expect(plan.groups.size).toBe(0);
    expect(plan.followers.size).toBe(0);
  });

  it("does not join products of different SKU families", () => {
    const other = product("o37", "CHINELO KN SLIN - AZUL 37", "999-OUT-37");
    const plan = planLooseSetupGroups(["a36"], [azul36, other], 0);
    expect(plan.groups.size).toBe(0);
  });

  it("joins the beach kit sizes the supplier registered one by one", () => {
    const kit3637 = product(
      "k3637",
      "CHINELO FEMININO KIT PRAIA COM BOLSA - ROSÊ 36/37",
      "028-KIT-PRA-ROS-3637",
    );
    const kit3839 = product(
      "k3839",
      "CHINELO FEMININO KIT PRAIA COM BOLSA - ROSÊ 38/39",
      "028-KIT-PRA-ROS-3839",
    );
    const plan = planLooseSetupGroups(["k3839"], [kit3637, kit3839], 0);
    expect(plan.groups.get("k3839")?.members.map(({ productId }) => productId)).toEqual([
      "k3637",
      "k3839",
    ]);
  });
});
