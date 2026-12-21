import { describe, expect, it } from "vitest";
import { storeSetupRequestSchema } from "./store-setups.ts";

function product(index: number) {
  return {
    productId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    title: `Produto de teste ${index}`,
    description: "Descrição do produto de teste com tamanho suficiente.",
    priceCents: 4990,
  };
}

function automaticPlan(count: number) {
  return {
    subject: "student-1",
    supplierId: "10000000-0000-4000-8000-000000000001",
    mode: "automatic" as const,
    products: Array.from({ length: count }, (_, index) => product(index + 1)),
  };
}

describe("storeSetupRequestSchema", () => {
  it("accepts an automatic plan with the twenty products of a Loja Pronta template", () => {
    expect(storeSetupRequestSchema.safeParse(automaticPlan(20)).success).toBe(true);
  });

  it("refuses an automatic plan above twenty products", () => {
    expect(storeSetupRequestSchema.safeParse(automaticPlan(21)).success).toBe(false);
  });

  it("keeps the approval plan at exactly five products", () => {
    const { mode: _mode, ...plan } = automaticPlan(6);

    expect(storeSetupRequestSchema.safeParse(plan).success).toBe(false);
    expect(storeSetupRequestSchema.safeParse(automaticPlan(5)).success).toBe(true);
  });
});
