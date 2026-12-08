import { describe, expect, it } from "vitest";
import { automaticDraftsFor } from "./automatic-drafts";

const PHOTOS = ["https://media.example.com/cover.png", "https://media.example.com/side.png"];

describe("automaticDraftsFor", () => {
  it("starts the cover, the title and the description", () => {
    const drafts = automaticDraftsFor({ imageUrls: PHOTOS, description: "Batom hidratante." });

    expect(drafts.map(({ kind, position }) => ({ kind, position }))).toEqual([
      { kind: "photo", position: 0 },
      { kind: "title", position: 0 },
      { kind: "description", position: 0 },
    ]);
  });

  it("leaves the description out when the supplier wrote none", () => {
    const drafts = automaticDraftsFor({ imageUrls: PHOTOS, description: "   " });

    expect(drafts.map(({ kind }) => kind)).toEqual(["photo", "title"]);
  });

  it("starts only the title and the description on a product without photos", () => {
    const drafts = automaticDraftsFor({ imageUrls: [], description: "Batom hidratante." });

    expect(drafts.map(({ kind }) => kind)).toEqual(["title", "description"]);
  });
});
