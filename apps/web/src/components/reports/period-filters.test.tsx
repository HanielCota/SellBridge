import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PeriodFilters } from "./period-filters";

describe("PeriodFilters", () => {
  it("keeps the custom range on the same row as the period button", () => {
    const markup = renderToStaticMarkup(
      <PeriodFilters
        search={{ period: "custom", from: "2026-11-01", to: "2026-11-30" }}
        resolvedFrom="2026-11-01"
        resolvedTo="2026-11-30"
        onChange={() => undefined}
      />,
    );

    const beforeRange = markup.slice(0, markup.indexOf('aria-label="Período personalizado'));
    expect(beforeRange).toContain('aria-label="Período: Personalizado"');
    expect(beforeRange.match(/<div/g)).toHaveLength(1);
  });
});
