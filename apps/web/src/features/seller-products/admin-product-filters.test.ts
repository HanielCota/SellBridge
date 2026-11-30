import { describe, expect, it } from "vitest";
import { adminProductFilterGroups, adminProductFilterPatch } from "./admin-product-filters";

describe("adminProductFilterGroups", () => {
  it("offers situation, stock, category and every supplier by name", () => {
    const groups = adminProductFilterGroups(
      { fornecedor: "s-1" },
      { suppliers: [{ id: "s-1", name: "Fortaleza Moda Praia" }], categories: [] },
    );

    expect(groups.map((group) => group.label)).toEqual([
      "Situação",
      "Estoque",
      "Categoria",
      "Fornecedor",
    ]);
    const supplier = groups.find((group) => group.key === "fornecedor");
    expect(supplier?.value).toBe("s-1");
    expect(supplier?.options.at(-1)).toEqual({ value: "s-1", label: "Fortaleza Moda Praia" });
  });
});

describe("adminProductFilterPatch", () => {
  it("keeps the chosen filters and drops the ones left on everyone", () => {
    expect(
      adminProductFilterPatch({
        situacao: "arquivado",
        estoque: "todos",
        categoria: "c-1",
        fornecedor: "todos",
      }),
    ).toEqual({
      situacao: "arquivado",
      estoque: undefined,
      categoria: "c-1",
      fornecedor: undefined,
    });
  });

  it("ignores a situation that is not an option", () => {
    expect(adminProductFilterPatch({ situacao: "vendido" }).situacao).toBeUndefined();
  });
});
