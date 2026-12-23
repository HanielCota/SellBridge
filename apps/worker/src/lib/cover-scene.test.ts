import { describe, expect, it } from "vitest";
import { COVER_TRIES, coverPrompt, coverScenes } from "./cover-scene.ts";

const CHOICE = { tenantId: "tenant-a", productId: "product", draftId: "draft-1", attempt: 0 };

describe("coverScenes", () => {
  it("tries another camera and another light on each try", () => {
    const scenes = coverScenes(CHOICE);

    expect(scenes).toHaveLength(COVER_TRIES);
    expect(new Set(scenes.map(({ camera }) => camera)).size).toBe(COVER_TRIES);
    expect(new Set(scenes.map(({ light }) => light)).size).toBe(COVER_TRIES);
  });

  it("starts a reseller's next attempt from another camera", () => {
    const first = coverScenes(CHOICE)[0];
    const next = coverScenes({ ...CHOICE, draftId: "draft-2", attempt: 1 })[0];

    expect(next?.camera).not.toBe(first?.camera);
  });

  it("spreads the resellers of one product over every camera", () => {
    const cameras = Array.from(
      { length: 60 },
      (_, reseller) => coverScenes({ ...CHOICE, tenantId: `tenant-${reseller}` })[0]?.camera,
    );

    expect(new Set(cameras).size).toBe(5);
  });
});

describe("coverPrompt", () => {
  it("changes only the photo and keeps the product and the white background", () => {
    const scene = { camera: "seen from above", light: "light from the left" };

    const prompt = coverPrompt(scene);

    expect(prompt).toContain("Camera: seen from above.");
    expect(prompt).toContain("Light: light from the left;");
    expect(prompt).toContain("plain pure white (#FFFFFF)");
    expect(prompt).toContain("Do not change, recolor, restyle or redesign the product.");
  });
});
