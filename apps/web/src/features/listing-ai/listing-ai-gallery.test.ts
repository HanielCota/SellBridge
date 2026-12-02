import { describe, expect, it } from "vitest";
import { galleryWithAiPhotos } from "./listing-ai-gallery";

const APP = "https://app.sellbridge.com.br";
const SUPPLIER = ["https://fornecedor.com/1.jpg", "https://fornecedor.com/2.jpg"];
const COVER_ID = "6f9d2b1e-4c1a-4f7e-9a51-0d2f7c3b8e11";

describe("galleryWithAiPhotos", () => {
  it("puts the AI cover in the cover's place and keeps the other supplier photos", () => {
    const gallery = galleryWithAiPhotos(SUPPLIER, [{ position: 0, draftId: COVER_ID }], APP);

    expect(gallery).toEqual([
      `${APP}/api/publicacao/fotos-ia/${COVER_ID}`,
      "https://fornecedor.com/2.jpg",
    ]);
  });

  it("keeps the supplier gallery when no AI photo was chosen", () => {
    expect(galleryWithAiPhotos(SUPPLIER, [], APP)).toEqual(SUPPLIER);
  });

  it("refuses two AI photos for the same place", () => {
    const chosen = [
      { position: 1, draftId: COVER_ID },
      { position: 1, draftId: "0b5a7f0e-1d1c-4a8e-8f3e-2c9e6c1d4b22" },
    ];

    expect(() => galleryWithAiPhotos(SUPPLIER, chosen, APP)).toThrow(/só uma foto/);
  });

  it("refuses an AI photo for a place the supplier gallery no longer has", () => {
    expect(() => galleryWithAiPhotos(SUPPLIER, [{ position: 2, draftId: COVER_ID }], APP)).toThrow(
      /Recarregue/,
    );
  });
});
