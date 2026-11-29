import { describe, expect, it } from "vitest";
import { customerRecordSearchSchema, openCustomerSection } from "./customer-sections";

describe("customerRecordSearchSchema", () => {
  it("keeps a known section", () => {
    expect(customerRecordSearchSchema.parse({ secao: "conta" })).toEqual({ secao: "conta" });
  });

  it("drops an unknown section instead of failing the page", () => {
    expect(customerRecordSearchSchema.parse({ secao: "qualquer" })).toEqual({ secao: undefined });
  });
});

describe("openCustomerSection", () => {
  it("opens the overview when no section is asked", () => {
    expect(openCustomerSection(undefined)).toBe("geral");
  });

  it("opens the asked section", () => {
    expect(openCustomerSection("historico")).toBe("historico");
  });
});
