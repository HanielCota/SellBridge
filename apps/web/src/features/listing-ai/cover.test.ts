import { describe, expect, it } from "vitest";
import { coverState, coverToChoose } from "./cover";
import type { ListingAiSlot } from "./draft-summary";

const idle: ListingAiSlot = {
  position: 0,
  versions: [],
  running: false,
  attemptsLeft: 3,
  failure: null,
};

function version(draftId: string, attempt: number) {
  return { draftId, attempt, description: null, title: null };
}

describe("coverToChoose", () => {
  it("starts with the automatic cover, even after she asked for others", () => {
    expect(coverToChoose({ versions: [version("automatic", 0), version("second", 1)] })).toBe(
      "automatic",
    );
  });

  it("takes the newest cover she asked for when the automatic one failed", () => {
    expect(coverToChoose({ versions: [version("first", 1), version("second", 2)] })).toBe("second");
  });

  it("chooses nothing while no cover is ready", () => {
    expect(coverToChoose(idle)).toBeNull();
  });
});

describe("coverState", () => {
  it("is ready as soon as a cover is chosen, even while another one is being made", () => {
    const state = coverState({
      hasSupplierPhoto: true,
      slot: { ...idle, running: true },
      chosenDraftId: "automatic",
      starting: false,
    });

    expect(state).toBe("ready");
  });

  it("is being made before the first answer arrives and while the AI runs", () => {
    expect(
      coverState({ hasSupplierPhoto: true, slot: idle, chosenDraftId: null, starting: true }),
    ).toBe("making");
    expect(
      coverState({
        hasSupplierPhoto: true,
        slot: { ...idle, running: true },
        chosenDraftId: null,
        starting: false,
      }),
    ).toBe("making");
  });

  it("is late when the AI failed, since the supplier's photo never goes out", () => {
    const slot = { ...idle, failure: "generation_failed" as const };

    expect(coverState({ hasSupplierPhoto: true, slot, chosenDraftId: null, starting: false })).toBe(
      "late",
    );
  });

  it("is the supplier's photo only when the AI is switched off", () => {
    const slot = { ...idle, failure: "not_configured" as const };

    expect(coverState({ hasSupplierPhoto: true, slot, chosenDraftId: null, starting: false })).toBe(
      "supplier",
    );
  });

  it("promises no cover for a product the supplier left without photos", () => {
    const states = [true, false].map((starting) =>
      coverState({ hasSupplierPhoto: false, slot: idle, chosenDraftId: null, starting }),
    );

    expect(states).toEqual(["no_photo", "no_photo"]);
  });
});
