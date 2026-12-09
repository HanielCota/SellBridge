import { describe, expect, it } from "vitest";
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

describe("summarizeListingAiDrafts", () => {
  it("lists the finished versions of a photo and the attempts it has left", () => {
    const first = photo({ attempt: 1 });
    const second = photo({ attempt: 2 });

    const { photos } = summarizeListingAiDrafts([first, second]);

    expect(photos).toEqual([
      {
        position: 0,
        versions: [
          { draftId: first.id, attempt: 1, description: null, title: null },
          { draftId: second.id, attempt: 2, description: null, title: null },
        ],
        running: false,
        attemptsLeft: 1,
        failure: null,
      },
    ]);
  });

  it("gives back the attempt of a failure and says why it failed", () => {
    const { photos } = summarizeListingAiDrafts([
      photo({ status: "failed", failureReason: "source_unavailable" }),
    ]);

    expect(photos[0]).toMatchObject({ attemptsLeft: 3, failure: "source_unavailable" });
  });

  it("forgets an old failure once a newer attempt runs", () => {
    const { photos } = summarizeListingAiDrafts([
      photo({ status: "failed", failureReason: "generation_failed" }),
      photo({ status: "pending" }),
    ]);

    expect(photos[0]).toMatchObject({ running: true, failure: null, attemptsLeft: 2 });
  });

  it("keeps each photo apart and the description on its own", () => {
    const summary = summarizeListingAiDrafts([
      photo({ photoPosition: 2 }),
      photo({ kind: "description", description: "Texto novo" }),
      photo({ photoPosition: 0 }),
    ]);

    expect(summary.photos.map(({ position }) => position)).toEqual([0, 2]);
    expect(summary.description.versions).toMatchObject([{ description: "Texto novo" }]);
  });

  it("keeps the product title apart from the group name", () => {
    const summary = summarizeListingAiDrafts([
      photo({ kind: "title", title: "Título do produto" }),
      photo({ kind: "title", photoPosition: 1, title: "Nome do grupo" }),
    ]);

    expect(summary.title.versions).toMatchObject([{ title: "Título do produto" }]);
    expect(summary.photos).toEqual([]);
  });

  it("keeps all three attempts after the automatic run", () => {
    const automatic = photo({ attempt: 0 });

    const { photos } = summarizeListingAiDrafts([automatic]);

    expect(photos[0]?.attemptsLeft).toBe(3);
    expect(photos[0]?.versions).toEqual([
      { draftId: automatic.id, attempt: 0, description: null, title: null },
    ]);
  });
});
