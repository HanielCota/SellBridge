import { describe, expect, it } from "vitest";
import { nothingPending, productSearchOf, supplierRecordSearchSchema } from "./supplier-sections";

describe("supplier record sections", () => {
  it("opens the overview when the section is missing or unknown", () => {
    expect(supplierRecordSearchSchema.parse({}).secao).toBe("geral");
    expect(supplierRecordSearchSchema.parse({ secao: "qualquer" }).secao).toBe("geral");
  });

  it("keeps a known section and the product list's search", () => {
    expect(
      supplierRecordSearchSchema.parse({ secao: "produtos", query: "CSV", page: "2" }),
    ).toEqual({ secao: "produtos", query: "CSV", page: 2, pageSize: 20 });
  });

  it("leaves the section out of the product search", () => {
    const search = supplierRecordSearchSchema.parse({ secao: "dados", query: "A" });
    expect(productSearchOf(search)).toEqual({ query: "A", page: 1, pageSize: 20 });
  });

  it("calls the overview empty only once every pending check is known and clear", () => {
    expect(nothingPending({ approved: true, hasPanel: true, activeFlags: 0 })).toBe(true);
    expect(nothingPending({ approved: null, hasPanel: true, activeFlags: 0 })).toBe(false);
    expect(nothingPending({ approved: true, hasPanel: true, activeFlags: null })).toBe(false);
    expect(nothingPending({ approved: false, hasPanel: true, activeFlags: 0 })).toBe(false);
    expect(nothingPending({ approved: true, hasPanel: false, activeFlags: 0 })).toBe(false);
    expect(nothingPending({ approved: true, hasPanel: true, activeFlags: 1 })).toBe(false);
  });
});
