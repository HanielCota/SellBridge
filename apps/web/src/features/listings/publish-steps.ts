import { listingDescriptionSchema, listingTitleSchema } from "@sellbridge/shared/schemas";
import { z } from "zod";

/** The publish screen, one decision at a time (decision of 22/12/2026). */
export const PUBLISH_STEPS = ["fotos", "texto", "preco"] as const;

export type PublishStep = (typeof PUBLISH_STEPS)[number];

export const FIRST_PUBLISH_STEP: PublishStep = "fotos";

/** The step in the address (`?passo=texto`), so the phone's back button returns one step. */
export const publishStepSchema = z.enum(PUBLISH_STEPS);

export function stepAfter(step: PublishStep): PublishStep | null {
  return PUBLISH_STEPS[PUBLISH_STEPS.indexOf(step) + 1] ?? null;
}

export function stepBefore(step: PublishStep): PublishStep | null {
  return PUBLISH_STEPS[PUBLISH_STEPS.indexOf(step) - 1] ?? null;
}

/** The step that holds the first field to fix, so a refused publication shows it. */
export function stepToFix(values: { title: string; description: string }): PublishStep {
  const textIsValid =
    listingTitleSchema.safeParse(values.title).success &&
    listingDescriptionSchema.safeParse(values.description).success;
  return textIsValid ? "preco" : "texto";
}
