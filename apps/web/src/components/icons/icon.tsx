import type { ComponentPropsWithRef } from "react";

/**
 * One Solar glyph (from `./solar`, generated): its SVG markup in each style the app draws. Render
 * it with `Icon` so every icon shares one style.
 */
export interface IconData {
  readonly name: string;
  /** The outline every icon uses by default. */
  readonly linear: string;
  /** The filled shape, for plain shapes like a rating star. */
  readonly bold: string;
}

/**
 * How heavy the glyph looks. `light`, `regular` and `bold` are the outline with a thinner or
 * thicker stroke; `solid` is the filled shape, only for marks that are filled by meaning (a given
 * rating star). Emphasis (the active menu item) comes from the row's color, never a heavier glyph.
 */
export type IconWeight = "light" | "regular" | "bold" | "solid";

/** Solar draws its outlines at 1.5 on a 24-unit grid. */
const OUTLINE_STROKE = 'stroke-width="1.5"';
const STROKE_BY_WEIGHT: Readonly<Record<"light" | "bold", string>> = {
  light: 'stroke-width="1.25"',
  bold: 'stroke-width="2"',
};

function markupFor(icon: IconData, weight: IconWeight): string {
  if (weight === "solid") return icon.bold;
  if (weight === "regular") return icon.linear;
  return icon.linear.replaceAll(OUTLINE_STROKE, STROKE_BY_WEIGHT[weight]);
}

export interface IconProps extends Omit<
  ComponentPropsWithRef<"svg">,
  "children" | "dangerouslySetInnerHTML" | "viewBox"
> {
  readonly icon: IconData;
  readonly weight?: IconWeight;
  /** Defaults to 1em, so an icon follows the text around it unless a size class says otherwise. */
  readonly size?: string | number;
}

/**
 * The app's only icon renderer. The markup comes from the generated `./solar` module (never from
 * user input), so it is set as the SVG's inner HTML.
 */
export function Icon({
  icon,
  weight = "regular",
  size = "1em",
  "aria-label": label,
  "aria-labelledby": labelledBy,
  ...svgProps
}: IconProps) {
  const isDecorative = !label && !labelledBy;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      data-icon={icon.name}
      aria-hidden={isDecorative || undefined}
      aria-label={label}
      aria-labelledby={labelledBy}
      role={isDecorative ? undefined : "img"}
      {...svgProps}
      dangerouslySetInnerHTML={{ __html: markupFor(icon, weight) }}
    />
  );
}
