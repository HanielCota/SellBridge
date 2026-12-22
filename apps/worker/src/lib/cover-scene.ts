import { createHash } from "node:crypto";

/** Tested on 21/12/2026: they make covers differ the most while the product stays the same. */
const CAMERAS = [
  "turned about 30 degrees to the left of the reference viewpoint",
  "turned about 30 degrees to the right of the reference viewpoint",
  "the reference viewpoint seen from much higher, looking about 40 degrees down",
  "turned about 30 degrees to the left and seen from higher, looking about 30 degrees down",
  "turned about 30 degrees to the right and seen from slightly higher",
] as const;
const LIGHTS = [
  "soft even light, with only a small faint shadow under the product",
  "light from the left, with a short soft shadow to the right",
  "light from the right, with a short soft shadow to the left",
  "soft light from above, with a small shadow under the product",
] as const;

/** Paid tries at one cover before the draft fails or keeps the best one it has. */
export const COVER_TRIES = 3;

/** How one cover is photographed: only the photo changes, never the product. */
export interface CoverScene {
  readonly camera: string;
  readonly light: string;
}

export interface CoverSceneChoice {
  readonly tenantId: string;
  readonly productId: string;
  readonly draftId: string;
  readonly attempt: number;
}

/** A stable non-negative number for a text, to spread resellers over the options. */
export function seedFrom(text: string): number {
  return createHash("sha256").update(text).digest().readUInt32BE(0);
}

/**
 * The scenes one draft tries, in order. Resellers of the same product start from different
 * cameras, and each new attempt or try of a reseller moves to the next one.
 */
export function coverScenes(choice: CoverSceneChoice): CoverScene[] {
  const firstCamera = seedFrom(`${choice.tenantId}:${choice.productId}`) + choice.attempt;
  const firstLight = seedFrom(choice.draftId);
  return Array.from({ length: COVER_TRIES }, (_, tryNumber) => ({
    camera: CAMERAS[(firstCamera + tryNumber) % CAMERAS.length] ?? CAMERAS[0],
    light: LIGHTS[(firstLight + tryNumber) % LIGHTS.length] ?? LIGHTS[0],
  }));
}

export function coverPrompt({ camera, light }: CoverScene): string {
  return `PRODUCT (must stay identical): The product is exactly the one in the reference image. Preserve its
shape, proportions, colors, materials, texture, seams, buttons, logos, printed text and every detail exactly.
Show the product alone, with nothing that was around it in the reference.

CHANGE (only the photo, never the product):
- Camera: ${camera}.
- Light: ${light}; neutral light that keeps the product's real colors.
- Background: plain pure white (#FFFFFF), seamless, with nothing else in the picture.
- Framing: the whole product visible, filling about 75% of the frame, with clean white on all four
sides; the shadow fades out completely before the edges.

DO NOT: Do not change, recolor, restyle or redesign the product. Do not add text, badges, prices, props,
other products or people. Do not mirror the product or any letters. If a part of the product is not
visible in the reference, show as little of it as possible instead of inventing details.
Square e-commerce cover photo.`;
}
