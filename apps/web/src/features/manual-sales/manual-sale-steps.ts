import type { DraftErrors } from "./manual-sale-draft";

export const MANUAL_SALE_STEPS = ["sale", "products", "review"] as const;
export type ManualSaleStep = (typeof MANUAL_SALE_STEPS)[number];

export const MANUAL_SALE_STEP_TITLES: Readonly<Record<ManualSaleStep, string>> = {
  sale: "A venda",
  products: "Produtos",
  review: "Conferir",
};

/** The step that shows the field an error key points to ("items.0.quantity" is on products). */
export function stepOfErrorKey(key: string): ManualSaleStep {
  if (key === "items" || key.startsWith("items.")) {
    return "products";
  }
  if (key === "marketplaceFeeCents") {
    return "review";
  }
  return "sale";
}

/** The errors that keep the reseller on this step: its own and those of the steps before it. */
export function errorsUpToStep(errors: DraftErrors, step: ManualSaleStep): DraftErrors {
  const limit = MANUAL_SALE_STEPS.indexOf(step);
  return Object.fromEntries(
    Object.entries(errors).filter(
      ([key]) => MANUAL_SALE_STEPS.indexOf(stepOfErrorKey(key)) <= limit,
    ),
  );
}

/** The earliest step with an error, where the form goes back to; null when nothing is wrong. */
export function firstStepWithError(errors: DraftErrors): ManualSaleStep | null {
  const steps = Object.keys(errors).map(stepOfErrorKey);
  return MANUAL_SALE_STEPS.find((step) => steps.includes(step)) ?? null;
}

export function nextStep(step: ManualSaleStep): ManualSaleStep {
  return MANUAL_SALE_STEPS[MANUAL_SALE_STEPS.indexOf(step) + 1] ?? step;
}

export function previousStep(step: ManualSaleStep): ManualSaleStep {
  return MANUAL_SALE_STEPS[MANUAL_SALE_STEPS.indexOf(step) - 1] ?? step;
}
