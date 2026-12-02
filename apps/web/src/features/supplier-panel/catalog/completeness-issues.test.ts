import type { CompletenessIssue } from "@sellbridge/shared/supplier-panel-catalog-completeness";
import { describe, expect, test } from "vitest";
import { withoutBlocking } from "./completeness-issues";

function issue(field: string, severity: CompletenessIssue["severity"]): CompletenessIssue {
  return { field, rule: `${field}-rule`, severity, message: field };
}

describe("withoutBlocking", () => {
  test("drops an improvement whose field already blocks publishing", () => {
    const blocking = [issue("packageWeightGrams", "blocking")];
    const improvements = [issue("packageWeightGrams", "improvement"), issue("gtin", "improvement")];

    const shown = withoutBlocking(improvements, blocking);

    expect(shown.map((entry) => entry.field)).toEqual(["gtin"]);
  });

  test("keeps every improvement when nothing blocks", () => {
    const improvements = [issue("gtin", "improvement")];

    const shown = withoutBlocking(improvements, []);

    expect(shown).toEqual(improvements);
  });
});
