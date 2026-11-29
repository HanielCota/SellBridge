import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import type { Ref, SVGProps } from "react";

/** One Hugeicons glyph (the data, not a component); render it with `Icon`. */
export type IconData = IconSvgElement;

/**
 * How heavy the glyph looks. Hugeicons' free set is stroke only, so the weights change the stroke
 * and add a fill: `tinted` washes the shape behind the strokes (the inner marks stay readable) and
 * `solid` fills it, for plain shapes like a rating star.
 */
export type IconWeight = "light" | "regular" | "bold" | "tinted" | "solid";

const STROKE_WIDTH: Readonly<Record<IconWeight, number>> = {
  light: 1.25,
  regular: 1.5,
  bold: 2,
  tinted: 1.5,
  solid: 1.5,
};

const FILL: Readonly<Record<IconWeight, { fill?: string; fillOpacity?: number }>> = {
  light: {},
  regular: {},
  bold: {},
  tinted: { fill: "currentColor", fillOpacity: 0.2 },
  solid: { fill: "currentColor" },
};

type SvgAttributes = Omit<
  SVGProps<SVGSVGElement>,
  "ref" | "fill" | "fillOpacity" | "stroke" | "strokeWidth" | "width" | "height"
>;

export interface IconProps extends SvgAttributes {
  readonly icon: IconData;
  readonly weight?: IconWeight;
  /** Defaults to 1em, so an icon follows the text around it unless a size class says otherwise. */
  readonly size?: string | number;
  readonly ref?: Ref<SVGSVGElement>;
}

/** The app's only icon renderer: every icon comes from Hugeicons through here. */
export function Icon({
  icon,
  weight = "regular",
  size = "1em",
  ref,
  "aria-label": label,
  "aria-labelledby": labelledBy,
  ...svgProps
}: IconProps) {
  const isDecorative = !label && !labelledBy;
  return (
    <HugeiconsIcon
      ref={ref}
      icon={icon}
      size={size}
      strokeWidth={STROKE_WIDTH[weight]}
      aria-hidden={isDecorative || undefined}
      aria-label={label}
      aria-labelledby={labelledBy}
      role={isDecorative ? undefined : "img"}
      {...FILL[weight]}
      {...svgProps}
    />
  );
}
