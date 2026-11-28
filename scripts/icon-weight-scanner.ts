/**
 * Checks the Phosphor weights in a TSX source against the rules in docs/ICONES-ESTILO.md: regular by
 * default, fill for an active or solid status, light for display icons, and bold only where a thin
 * stroke would vanish (a small mark or a functional glyph such as a check or a caret).
 */

export interface IconWeightViolation {
  line: number;
  element: string;
  weight: string;
}

/** Glyphs that are marks, not pictures: bold keeps them legible at any size. */
const BOLD_GLYPHS = new Set([
  "Check",
  "X",
  "Plus",
  "Minus",
  "CaretUp",
  "CaretDown",
  "CaretLeft",
  "CaretRight",
  "DotsThree",
  "DotsThreeVertical",
  "CircleNotch",
  "ExclamationMark",
  "Info",
]);

const FORBIDDEN_WEIGHTS = new Set(["duotone", "thin"]);

/** Up to 14 px (`size-3.5`) a regular stroke turns faint, so bold is allowed there. */
const SMALL_SIZE_CLASS = /(?:^|[\s"'`])size-(?:2|2\.5|3|3\.5)(?=$|[\s"'`])/;

const SELF_CLOSING_ELEMENT = /<([A-Za-z][\w.]*)\s([^<>]*?)\/>/gs;
const LITERAL_WEIGHT =
  /(?:^|\s)weight\s*=\s*(?:"([a-z]+)"|'([a-z]+)'|\{\s*(?:"([a-z]+)"|'([a-z]+)')\s*\})/;

function glyphName(element: string): string {
  const lastSegment = element.split(".").at(-1) ?? element;
  return lastSegment.replace(/Icon$/, "");
}

function isAllowedBold(element: string, attributes: string): boolean {
  if (BOLD_GLYPHS.has(glyphName(element))) {
    return true;
  }
  return SMALL_SIZE_CLASS.test(attributes);
}

function lineAt(source: string, index: number): number {
  return source.slice(0, index).split("\n").length;
}

export function findIconWeightViolations(source: string): IconWeightViolation[] {
  const violations: IconWeightViolation[] = [];
  for (const match of source.matchAll(SELF_CLOSING_ELEMENT)) {
    const [, element = "", attributes = ""] = match;
    const literal = LITERAL_WEIGHT.exec(attributes);
    const weight = literal?.[1] ?? literal?.[2] ?? literal?.[3] ?? literal?.[4];
    if (weight === undefined) {
      continue;
    }

    const forbidden = FORBIDDEN_WEIGHTS.has(weight);
    const misplacedBold = weight === "bold" && !isAllowedBold(element, attributes);
    if (forbidden || misplacedBold) {
      violations.push({ line: lineAt(source, match.index), element, weight });
    }
  }
  return violations;
}
