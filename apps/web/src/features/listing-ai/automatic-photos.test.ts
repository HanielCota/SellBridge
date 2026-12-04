import { describe, expect, it } from "vitest";
import { automaticPhotosToChoose } from "./automatic-photos";
import { type ListingAiDraftRow, summarizeListingAiDrafts } from "./draft-summary";

function photo(overrides: Partial<ListingAiDraftRow>): ListingAiDraftRow {
  return {
    id: crypto.randomUUID(),
    kind: "photo",
    photoPosition: 0,
    attempt: 1,
    status: "ready",
    failureReason: null,
    description: null,
    ...overrides,
  };
}

describe("automaticPhotosToChoose", () => {
  it("picks the finished automatic photo of a photo nobody chose yet", () => {
    const automatic = photo({ attempt: 0 });
    const { photos } = summarizeListingAiDrafts([automatic, photo({ attempt: 1 })]);

    const chosen = automaticPhotosToChoose(photos, new Set());

    expect(chosen).toEqual([{ position: 0, draftId: automatic.id }]);
  });

  it("leaves a photo the reseller already chose, even the original", () => {
    const { photos } = summarizeListingAiDrafts([photo({ attempt: 0 })]);

    const chosen = automaticPhotosToChoose(photos, new Set([0]));

    expect(chosen).toEqual([]);
  });

  it("picks nothing while the automatic photo is still running", () => {
    const { photos } = summarizeListingAiDrafts([photo({ attempt: 0, status: "pending" })]);

    const chosen = automaticPhotosToChoose(photos, new Set());

    expect(chosen).toEqual([]);
  });
});
