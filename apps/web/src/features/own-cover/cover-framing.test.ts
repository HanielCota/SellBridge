import { describe, expect, it } from "vitest";
import { coverFramingSchema, maxZoomFor, squareOf, WHOLE_PHOTO } from "./cover-framing";

const landscape = { width: 2000, height: 1000 };

describe("squareOf", () => {
  it("fits the whole photo, with the margins past its short edges", () => {
    expect(squareOf(landscape, WHOLE_PHOTO)).toEqual({ left: 0, top: -500, side: 2000 });
  });

  it("cuts a smaller square as the photo gets closer", () => {
    expect(squareOf(landscape, { zoom: 2, offsetX: 0, offsetY: 0 })).toEqual({
      left: 500,
      top: 0,
      side: 1000,
    });
  });

  it("moves the square against the drag", () => {
    expect(squareOf(landscape, { zoom: 2, offsetX: 0.5, offsetY: 0 }).left).toBe(0);
  });

  it("never cuts less than the marketplaces accept", () => {
    expect(squareOf({ width: 600, height: 600 }, { zoom: 3, offsetX: 0, offsetY: 0 }).side).toBe(
      500,
    );
  });
});

describe("maxZoomFor", () => {
  it.each([
    [{ width: 500, height: 500 }, 1],
    [{ width: 1000, height: 800 }, 2],
    [{ width: 4000, height: 3000 }, 3],
    [{ width: 0, height: 0 }, 1],
    [{ width: Number.NaN, height: 10 }, 1],
  ])("lets a photo of %o get %d times closer", (size, zoom) => {
    expect(maxZoomFor(size)).toBe(zoom);
  });
});

describe("coverFramingSchema", () => {
  it.each([{ zoom: "0" }, { zoom: "4" }, { offsetX: "NaN" }, { offsetY: "9" }])(
    "refuses %o",
    (part) => {
      const framing = { zoom: "1", offsetX: "0", offsetY: "0", ...part };

      expect(coverFramingSchema.safeParse(framing).success).toBe(false);
    },
  );
});
