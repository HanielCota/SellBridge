import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { countTagClassName } from "@/components/layout/nav-tab-parts";
import { buttonVariants } from "@/components/ui/button";

/*
 * Light-mode contrast of the tokens used for small graphics and focus (WCAG 2.2 AA, 1.4.11:
 * 3:1 for interface parts). Read from styles.css so a token edit cannot silently fall below it.
 */
const stylesheet = readFileSync(fileURLToPath(new URL("./styles.css", import.meta.url)), "utf8");

function tokensIn(block: string): Map<string, string> {
  const tokens = new Map<string, string>();
  for (const match of block.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) {
    const [, name, value] = match;
    if (name !== undefined && value !== undefined) {
      tokens.set(name, value.trim());
    }
  }
  return tokens;
}

/** The light theme: the `:root` block (the dark one is `.dark`, right after it). */
function lightTokens(): Map<string, string> {
  const start = stylesheet.indexOf("\n:root {");
  const end = stylesheet.indexOf("\n.dark {");
  return tokensIn(stylesheet.slice(start, end));
}

/** The dark theme: the light tokens with the `.dark` block on top, as the browser cascades them. */
function darkTokens(): Map<string, string> {
  const start = stylesheet.indexOf("\n.dark {");
  const end = stylesheet.indexOf("\n}", start);
  return new Map([...lightTokens(), ...tokensIn(stylesheet.slice(start, end))]);
}

/** A token's own oklch(), following `var(--other)` within the same theme. */
function resolve(theme: Map<string, string>, name: string): string | undefined {
  const value = theme.get(name);
  const reference = value?.match(/^var\(--([a-z0-9-]+)\)$/)?.[1];
  return reference === undefined ? value : resolve(theme, reference);
}

type Linear = readonly [number, number, number];

function parseOklch(value: string | undefined): Linear {
  const match = value?.match(/^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/);
  if (match === null || match === undefined) {
    throw new Error(`token sem oklch(L C H) simples: ${value}`);
  }
  const [lightness, chroma, hue] = [match[1], match[2], match[3]].map(Number);
  return oklchToLinearSrgb(lightness ?? 0, chroma ?? 0, hue ?? 0);
}

function parseColor(value: string | undefined): Linear {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value ?? "");
  if (hex === null) {
    return parseOklch(value);
  }

  const [, red = "00", green = "00", blue = "00"] = hex;
  return [
    toLinear(Number.parseInt(red, 16) / 255),
    toLinear(Number.parseInt(green, 16) / 255),
    toLinear(Number.parseInt(blue, 16) / 255),
  ];
}

const clampChannel = (channel: number) => Math.min(1, Math.max(0, channel));

/** Björn Ottosson's OKLab matrices (https://bottosson.github.io/posts/oklab/). */
function oklchToLinearSrgb(lightness: number, chroma: number, hue: number): Linear {
  const radians = (hue * Math.PI) / 180;
  const greenRed = chroma * Math.cos(radians);
  const blueYellow = chroma * Math.sin(radians);
  const long = (lightness + 0.3963377774 * greenRed + 0.2158037573 * blueYellow) ** 3;
  const medium = (lightness - 0.1055613458 * greenRed - 0.0638541728 * blueYellow) ** 3;
  const short = (lightness - 0.0894841775 * greenRed - 1.291485548 * blueYellow) ** 3;
  return [
    clampChannel(4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short),
    clampChannel(-1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short),
    clampChannel(-0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short),
  ];
}

const toGamma = (channel: number) =>
  channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055;
const toLinear = (channel: number) =>
  channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;

/** `color` at `alpha` over `base`, blended like the browser (in sRGB). */
function over(color: Linear, alpha: number, base: Linear): Linear {
  const [red, green, blue] = color.map((channel, index) =>
    toLinear(toGamma(channel) * alpha + toGamma(base[index] ?? 0) * (1 - alpha)),
  );
  return [red ?? 0, green ?? 0, blue ?? 0];
}

function luminance([red, green, blue]: Linear): number {
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first: Linear, second: Linear): number {
  const [light, dark] = [luminance(first), luminance(second)].toSorted(
    (left, right) => right - left,
  );
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

const tokens = lightTokens();
const card = parseColor(tokens.get("card"));
const background = parseColor(tokens.get("background"));
const INTERFACE_MINIMUM = 3;

describe("light-mode contrast of small graphics", () => {
  it.each(["brand-mark", "finance-gain"])(
    "--%s reaches 3:1 on cards and on the page background",
    (token) => {
      const color = parseColor(tokens.get(token));
      expect(contrast(color, card)).toBeGreaterThanOrEqual(INTERFACE_MINIMUM);
      expect(contrast(color, background)).toBeGreaterThanOrEqual(INTERFACE_MINIMUM);
    },
  );

  it("--ring reaches 3:1 at the 70% the global focus outline draws it", () => {
    const ring = parseColor(tokens.get("ring"));
    expect(contrast(over(ring, 0.7, card), card)).toBeGreaterThanOrEqual(INTERFACE_MINIMUM);
    expect(contrast(over(ring, 0.7, background), background)).toBeGreaterThanOrEqual(
      INTERFACE_MINIMUM,
    );
  });

  it("the switch's off track (foreground at 45%) reaches 3:1 on cards", () => {
    const foreground = parseColor(tokens.get("foreground"));
    expect(contrast(over(foreground, 0.45, card), card)).toBeGreaterThanOrEqual(INTERFACE_MINIMUM);
  });
});

const TEXT_MINIMUM = 4.5;

describe.each([
  ["light", lightTokens()],
  ["dark", darkTokens()],
])("%s theme: chosen items, actions and checkboxes", (_theme, theme) => {
  const color = (name: string) => parseColor(resolve(theme, name));

  it("the chosen item's label reads at 4.5:1 on its fill", () => {
    expect(contrast(color("selected-foreground"), color("selected"))).toBeGreaterThanOrEqual(
      TEXT_MINIMUM,
    );
  });

  it("the action button's label reads at 4.5:1 on the action green", () => {
    expect(contrast(color("primary-foreground"), color("primary"))).toBeGreaterThanOrEqual(
      TEXT_MINIMUM,
    );
  });

  it("an empty checkbox's border (foreground at 45%) reaches 3:1 on cards", () => {
    const surface = color("card");
    expect(contrast(over(color("foreground"), 0.45, surface), surface)).toBeGreaterThanOrEqual(
      INTERFACE_MINIMUM,
    );
  });
});

describe("dark theme: the chosen item stays quieter than the action", () => {
  const theme = darkTokens();
  const color = (name: string) => parseColor(resolve(theme, name));

  it("the chosen item's fill is darker than the action green", () => {
    expect(luminance(color("selected"))).toBeLessThan(luminance(color("primary")));
  });
});

/** The text color a class list paints: `text-<token>` or `text-[color-mix(…var(--token),black_N%)]`. */
function textColorIn(classes: string, prefix: "" | "hover:"): Linear | undefined {
  const escaped = prefix.replace(":", "\\:");
  const mixed = new RegExp(
    `(?:^|\\s)${escaped}text-\\[color-mix\\(in_oklch,var\\(--([a-z-]+)\\),black_(\\d+)%\\)\\]`,
  ).exec(classes);
  if (mixed !== null) {
    const value = resolve(tokens, mixed[1] ?? "");
    const darkening = Number(mixed[2]) / 100;
    const parts = value?.match(/^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/);
    if (parts === null || parts === undefined) return undefined;
    const keep = 1 - darkening;
    return oklchToLinearSrgb(Number(parts[1]) * keep, Number(parts[2]) * keep, Number(parts[3]));
  }
  const plain = new RegExp(`(?:^|\\s)${escaped}text-([a-z-]+)(?:\\s|$)`).exec(classes);
  return plain === null ? undefined : parseColor(resolve(tokens, plain[1] ?? ""));
}

const lightColor = (name: string) => parseColor(resolve(tokens, name));

describe("light theme: tinted labels keep 4.5:1 where the tint gets darker", () => {
  it("the danger button's label reads at 4.5:1 on its hover tint", () => {
    const classes = buttonVariants({ variant: "destructive" });
    const label = textColorIn(classes, "hover:") ?? textColorIn(classes, "");
    const hoverFill = over(lightColor("destructive"), 0.15, background);

    expect(label).toBeDefined();
    expect(contrast(label ?? hoverFill, hoverFill)).toBeGreaterThanOrEqual(TEXT_MINIMUM);
  });

  it.each([false, true])(
    "the menu counter (error: %s) reads at 4.5:1 while its item is hovered",
    (isError) => {
      const label = textColorIn(countTagClassName({ isError }), "");
      const hoveredItem = over(lightColor("foreground"), 0.05, lightColor("sidebar"));
      const tag = over(lightColor(isError ? "destructive" : "brand"), 0.15, hoveredItem);

      expect(label).toBeDefined();
      expect(contrast(label ?? tag, tag)).toBeGreaterThanOrEqual(TEXT_MINIMUM);
    },
  );
});
