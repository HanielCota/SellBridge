import { describe, expect, it } from "vitest";
import {
  automaticDescriptionStep,
  automaticDescriptionToUse,
  descriptionInUse,
} from "./automatic-description";
import type { ListingAiSlot } from "./draft-summary";

const SUPPLIER = "Batom hidratante com 3,5 g.";
const AUTOMATIC = "Hidratação para os lábios num batom de 3,5 g.";
const SECOND = "Batom de 3,5 g que hidrata os lábios.";

function slotWith(versions: { attempt: number; description: string }[]): ListingAiSlot {
  return {
    position: 0,
    versions: versions.map((version, index) => ({ draftId: `draft-${index}`, ...version })),
    running: false,
    attemptsLeft: 3,
    failure: null,
  };
}

describe("automaticDescriptionToUse", () => {
  it("puts the automatic text in a field that still holds the supplier's", () => {
    const slot = slotWith([{ attempt: 0, description: AUTOMATIC }]);

    expect(automaticDescriptionToUse(slot, { current: SUPPLIER, supplier: SUPPLIER })).toBe(
      AUTOMATIC,
    );
  });

  it("keeps a text the reseller already changed", () => {
    const slot = slotWith([{ attempt: 0, description: AUTOMATIC }]);

    expect(
      automaticDescriptionToUse(slot, { current: "Meu texto", supplier: SUPPLIER }),
    ).toBeNull();
  });

  it("waits while the automatic text is not ready", () => {
    const slot = slotWith([{ attempt: 1, description: SECOND }]);

    expect(automaticDescriptionToUse(slot, { current: SUPPLIER, supplier: SUPPLIER })).toBeNull();
  });
});

describe("descriptionInUse", () => {
  const slot = slotWith([
    { attempt: 0, description: AUTOMATIC },
    { attempt: 1, description: SECOND },
  ]);

  it("says the AI text is in use, with its version", () => {
    expect(descriptionInUse(slot, { current: SECOND, supplier: SUPPLIER })).toEqual({
      source: "ai",
      version: { draftId: "draft-1", attempt: 1, description: SECOND },
    });
  });

  it("says the supplier text is in use", () => {
    expect(descriptionInUse(slot, { current: SUPPLIER, supplier: SUPPLIER })).toEqual({
      source: "supplier",
    });
  });

  it("says the reseller edited the text", () => {
    expect(descriptionInUse(slot, { current: `${AUTOMATIC} Novo.`, supplier: SUPPLIER })).toEqual({
      source: "edited",
    });
  });
});

describe("automaticDescriptionStep", () => {
  it("waits for the automatic text while the field holds the supplier's", () => {
    const step = automaticDescriptionStep("waiting", slotWith([]), {
      current: SUPPLIER,
      supplier: SUPPLIER,
    });

    expect(step).toEqual({ state: "waiting", text: null });
  });

  it("puts the automatic text in once", () => {
    const slot = slotWith([{ attempt: 0, description: AUTOMATIC }]);

    const step = automaticDescriptionStep("waiting", slot, {
      current: SUPPLIER,
      supplier: SUPPLIER,
    });

    expect(step).toEqual({ state: "settled", text: AUTOMATIC });
  });

  it("keeps the supplier's text the reseller restored after editing before the AI finished", () => {
    const slot = slotWith([{ attempt: 0, description: AUTOMATIC }]);
    const edited = automaticDescriptionStep("waiting", slotWith([]), {
      current: "Meu texto.",
      supplier: SUPPLIER,
    });

    const restored = automaticDescriptionStep(edited.state, slot, {
      current: SUPPLIER,
      supplier: SUPPLIER,
    });

    expect(restored).toEqual({ state: "settled", text: null });
  });
});
