import { adminSupplierListSearchSchema } from "@sellbridge/shared/schemas";
import { describe, expect, it } from "vitest";
import { supplierFilterGroups, supplierFilterPatch } from "./supplier-filters";

describe("supplierFilterGroups", () => {
  it("offers the table's columns, then the states and niches the suppliers have", () => {
    const search = adminSupplierListSearchSchema.parse({ uf: "mg", situacao: "ativo" });

    const groups = supplierFilterGroups(search, { niches: ["Calçados"], states: ["MG", "SP"] });

    expect(groups.map((group) => group.label)).toEqual([
      "Situação",
      "Recebimento",
      "Acesso ao painel",
      "Estado",
      "Nicho",
    ]);
    expect(groups.find((group) => group.key === "uf")?.value).toBe("MG");
    expect(
      groups.find((group) => group.key === "uf")?.options.map((option) => option.value),
    ).toEqual(["todos", "MG", "SP"]);
  });
});

describe("supplierFilterPatch", () => {
  it("keeps the chosen filters and goes back to the first page", () => {
    expect(
      supplierFilterPatch({
        situacao: "desativado",
        recebimento: "sem-conta",
        panel: "has",
        uf: "SP",
        nicho: "Casa",
      }),
    ).toEqual({
      situacao: "desativado",
      recebimento: "sem-conta",
      panel: "has",
      uf: "SP",
      nicho: "Casa",
      page: 1,
    });
  });

  it("drops what is left on everyone or is not an option", () => {
    expect(
      supplierFilterPatch({
        situacao: "todos",
        recebimento: "talvez",
        panel: "todos",
        uf: "todos",
      }),
    ).toEqual({
      situacao: undefined,
      recebimento: undefined,
      panel: undefined,
      uf: undefined,
      nicho: undefined,
      page: 1,
    });
  });
});
