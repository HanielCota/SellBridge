import { DEFAULT_FEE_SCHEDULE } from "@sellbridge/shared/fee-model";
import { describe, expect, it } from "vitest";
import { OPENING_MARGIN_PERCENT, openingPrice, readyPrices } from "./opening-price";
import { DEFAULT_SALE_CHANNELS, estimateProfit, shelfPriceForMargin } from "./profit";

const schedule = DEFAULT_FEE_SCHEDULE;
const channels = DEFAULT_SALE_CHANNELS;

describe("openingPrice", () => {
  it("opens on the 30% margin price, not on the supplier's suggestion", () => {
    const product = { costCents: 2_100, weightGrams: 300, suggestedPriceCents: 3_390 };

    const opening = openingPrice(product, schedule, channels);

    expect(opening.choice).toBe("margin");
    expect(opening.priceCents).toBe(
      shelfPriceForMargin(product, OPENING_MARGIN_PERCENT, schedule, channels),
    );
    const estimate = estimateProfit(opening.priceCents, product, schedule, channels);
    expect((estimate?.profitCents ?? 0) * 100).toBeGreaterThanOrEqual(
      opening.priceCents * OPENING_MARGIN_PERCENT,
    );
  });

  it("falls back to the supplier's price typed by hand when no ready price fits", () => {
    const product = { costCents: 100_000_000, weightGrams: 300, suggestedPriceCents: 1_000 };

    expect(openingPrice(product, schedule, channels)).toEqual({
      choice: "custom",
      priceCents: 1_000,
    });
  });
});

describe("readyPrices", () => {
  it("offers the margin first and the supplier's suggestion second", () => {
    const product = { costCents: 2_100, weightGrams: 300, suggestedPriceCents: 9_990 };

    expect(readyPrices(product, schedule, channels).map((option) => option.choice)).toEqual([
      "margin",
      "suggested",
    ]);
  });

  it("leaves out a supplier suggestion that would sell at a loss", () => {
    const product = { costCents: 2_100, weightGrams: 300, suggestedPriceCents: 2_000 };

    expect(readyPrices(product, schedule, channels).map((option) => option.choice)).toEqual([
      "margin",
    ]);
  });
});
