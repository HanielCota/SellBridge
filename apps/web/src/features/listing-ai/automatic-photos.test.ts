import { describe, expect, it } from "vitest";
import { automaticPhotosToChoose, offersOriginalPhoto } from "./automatic-photos";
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
    title: null,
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

  it("leaves a photo the reseller already chose", () => {
    const { photos } = summarizeListingAiDrafts([photo({ attempt: 0 })]);

    const chosen = automaticPhotosToChoose(photos, new Set([0]));

    expect(chosen).toEqual([]);
  });

  it("picks nothing while the automatic photo is still running", () => {
    const { photos } = summarizeListingAiDrafts([photo({ attempt: 0, status: "pending" })]);

    const chosen = automaticPhotosToChoose(photos, new Set());

    expect(chosen).toEqual([]);
  });

  it("picks the newest AI cover when the automatic run failed and the reseller made others", () => {
    const newest = photo({ attempt: 2 });
    const { photos } = summarizeListingAiDrafts([
      photo({ attempt: 0, status: "failed", failureReason: "generation_failed" }),
      photo({ attempt: 1 }),
      newest,
    ]);

    const chosen = automaticPhotosToChoose(photos, new Set());

    expect(chosen).toEqual([{ position: 0, draftId: newest.id }]);
  });

  it("does not pick a manual AI version on a gallery photo", () => {
    const { photos } = summarizeListingAiDrafts([photo({ photoPosition: 2, attempt: 1 })]);

    const chosen = automaticPhotosToChoose(photos, new Set());

    expect(chosen).toEqual([]);
  });
});

describe("offersOriginalPhoto", () => {
  it("stops offering the original cover once the AI made one", () => {
    const offered = offersOriginalPhoto({
      position: 0,
      versions: [{ draftId: "a", attempt: 0, description: null, title: null }],
    });

    expect(offered).toBe(false);
  });

  it("keeps the original cover while the AI has no photo, as when it is off or failed", () => {
    const offered = offersOriginalPhoto({ position: 0, versions: [] });

    expect(offered).toBe(true);
  });

  it("keeps the original on the other photos", () => {
    const offered = offersOriginalPhoto({
      position: 1,
      versions: [{ draftId: "a", attempt: 1, description: null, title: null }],
    });

    expect(offered).toBe(true);
  });
});
