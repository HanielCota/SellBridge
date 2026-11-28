import { describe, expect, it } from "vitest";
import { findIconWeightViolations } from "./icon-weight-scanner.ts";

describe("findIconWeightViolations", () => {
  it("accepts icons without a weight and with regular, fill or light", () => {
    const source = [
      '<HouseIcon className="size-4" />',
      '<HouseIcon weight="regular" />',
      '<StarIcon weight="fill" className="size-4" />',
      '<ImageIcon weight="light" className="size-8" />',
    ].join("\n");
    expect(findIconWeightViolations(source)).toEqual([]);
  });

  it("rejects duotone and thin anywhere", () => {
    const source =
      '<TagIcon weight="duotone" />\n<TagIcon\n  className="size-8"\n  weight="thin"\n/>';
    expect(findIconWeightViolations(source)).toEqual([
      { line: 1, element: "TagIcon", weight: "duotone" },
      { line: 2, element: "TagIcon", weight: "thin" },
    ]);
  });

  it("allows bold on functional glyphs at any size", () => {
    const source =
      '<CheckIcon weight="bold" />\n<CaretDownIcon className="size-5" weight="bold" />';
    expect(findIconWeightViolations(source)).toEqual([]);
  });

  it("allows bold on any icon at 14 px or smaller", () => {
    const source =
      '<style.icon className="size-2.5" weight="bold" />\n<Icon className="mt-px size-3.5" weight="bold" />';
    expect(findIconWeightViolations(source)).toEqual([]);
  });

  it("rejects bold on a picture icon at body size", () => {
    const source =
      '<StorefrontIcon weight="bold" />\n<GiftIcon className="size-4" weight="bold" />';
    expect(findIconWeightViolations(source)).toEqual([
      { line: 1, element: "StorefrontIcon", weight: "bold" },
      { line: 2, element: "GiftIcon", weight: "bold" },
    ]);
  });

  it("does not take size-3.5 inside a longer class for a small size", () => {
    expect(
      findIconWeightViolations('<GiftIcon className="md:size-3.5x" weight="bold" />'),
    ).toHaveLength(1);
  });

  it("ignores weights chosen at run time", () => {
    expect(findIconWeightViolations('<StarIcon weight={on ? "fill" : "regular"} />')).toEqual([]);
  });

  it("checks literal weights in quoted attributes and static expressions", () => {
    const source = [
      "<TagIcon weight='duotone' />",
      '<TagIcon weight = { "thin" } />',
      "<TagIcon weight={'bold'} />",
    ].join("\n");

    expect(findIconWeightViolations(source)).toEqual([
      { line: 1, element: "TagIcon", weight: "duotone" },
      { line: 2, element: "TagIcon", weight: "thin" },
      { line: 3, element: "TagIcon", weight: "bold" },
    ]);
  });

  it("ignores unrelated attributes that end in weight", () => {
    expect(findIconWeightViolations('<TagIcon data-weight="bold" weight="regular" />')).toEqual([]);
  });
});
