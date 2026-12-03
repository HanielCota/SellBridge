import { describe, expect, it } from "vitest";
import {
  errorsUpToStep,
  firstStepWithError,
  nextStep,
  previousStep,
  stepOfErrorKey,
} from "./manual-sale-steps";

const ERRORS = {
  buyerName: "Digite o nome do comprador",
  items: "Adicione pelo menos um produto",
  marketplaceFeeCents: "Confira a taxa",
};

describe("manual sale steps", () => {
  it("places each field's error on the step that shows the field", () => {
    expect(stepOfErrorKey("externalOrderId")).toBe("sale");
    expect(stepOfErrorKey("items")).toBe("products");
    expect(stepOfErrorKey("items.2.unitPriceCents")).toBe("products");
    expect(stepOfErrorKey("marketplaceFeeCents")).toBe("review");
  });

  it("lets the first step go on while only later steps have errors", () => {
    expect(errorsUpToStep({ items: "x", marketplaceFeeCents: "y" }, "sale")).toEqual({});
  });

  it("keeps the products step on its own errors and those before it", () => {
    expect(errorsUpToStep(ERRORS, "products")).toEqual({
      buyerName: ERRORS.buyerName,
      items: ERRORS.items,
    });
  });

  it("goes back to the earliest step with an error", () => {
    expect(firstStepWithError({ marketplaceFeeCents: "y", items: "x" })).toBe("products");
    expect(firstStepWithError({})).toBeNull();
  });

  it("stays on the last and the first step at the ends", () => {
    expect(nextStep("review")).toBe("review");
    expect(previousStep("sale")).toBe("sale");
    expect(nextStep("sale")).toBe("products");
  });
});
