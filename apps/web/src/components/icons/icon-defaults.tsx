import { IconContext, type IconProps } from "@phosphor-icons/react";
import type { ReactNode } from "react";

/**
 * The one place the icon defaults live: the regular weight, sized by the text around it and colored
 * by it. A different weight is the exception the rules in docs/ICONES-ESTILO.md allow, never a taste.
 */
const ICON_DEFAULTS: IconProps = {
  weight: "regular",
  size: "1em",
  color: "currentColor",
  mirrored: false,
};

export function IconDefaults({ children }: { children: ReactNode }) {
  return <IconContext.Provider value={ICON_DEFAULTS}>{children}</IconContext.Provider>;
}
