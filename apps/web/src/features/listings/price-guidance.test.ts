import { DEFAULT_FEE_SCHEDULE, priceFloorProblemOnChannels } from "@sellbridge/shared/fee-model";
import { parseBrlToCents } from "@sellbridge/shared/money";
import { describe, expect, it } from "vitest";
import { earningsNote, lossWarning, priceNote } from "./price-guidance";
import { DEFAULT_SALE_CHANNELS, estimateProfit } from "./profit";

/** `Intl` separates the symbol with a no-break space. */
function plain(text: string | null): string {
  return (text ?? "").replaceAll("\u00a0", " ");
}

describe("priceNote", () => {
  const prices = { recommendedCents: 9_090, suggestedCents: 7_990 };

  it("says the filled price is the recommended one and tells the supplier's", () => {
    expect(plain(priceNote({ ...prices, priceCents: 9_090 }))).toBe(
      "Este é o preço recomendado. O fornecedor sugere R$ 79,90.",
    );
  });

  it("only tells the supplier's price once she typed her own", () => {
    expect(plain(priceNote({ ...prices, priceCents: 8_500 }))).toBe(
      "O fornecedor sugere R$ 79,90.",
    );
  });

  it("recommends nothing while the field is empty and no price fits", () => {
    expect(plain(priceNote({ ...prices, recommendedCents: null, priceCents: null }))).toBe(
      "O fornecedor sugere R$ 79,90.",
    );
  });
});

describe("earningsNote", () => {
  it("says what she earns, and that it is approximate while the fees are an estimate", () => {
    expect(plain(earningsNote(2_748, false))).toBe("Você ganha R$ 27,48 em cada venda");
    expect(plain(earningsNote(2_748, true))).toBe("Você ganha cerca de R$ 27,48 em cada venda");
  });
});

describe("lossWarning", () => {
  const schedule = DEFAULT_FEE_SCHEDULE;

  it("names a price that stops losing money", () => {
    const product = { costCents: 3_684, weightGrams: 300 };

    const warning = plain(lossWarning(product, schedule, DEFAULT_SALE_CHANNELS));

    const named = parseBrlToCents(/R\$ ([\d.,]+)\.$/.exec(warning)?.[1] ?? "");
    const estimate = estimateProfit(named, product, schedule, DEFAULT_SALE_CHANNELS);
    expect(estimate?.profitCents).toBeGreaterThanOrEqual(0);
  });

  it("names a price that pays on both stores when they charge by different price ranges", () => {
    const product = { costCents: 3_474, weightGrams: 300 };
    const channels = ["mercado_livre", "shopee"] as const;

    const warning = plain(lossWarning(product, schedule, channels));

    const named = parseBrlToCents(/R\$ ([\d.,]+)\.$/.exec(warning)?.[1] ?? "") ?? 0;
    expect(priceFloorProblemOnChannels(named, product, schedule, channels)).toBeNull();
    expect(priceFloorProblemOnChannels(named - 1, product, schedule, channels)).not.toBeNull();
  });

  it("names no price when none can pay", () => {
    const product = { costCents: 100_000_000, weightGrams: 300 };

    expect(lossWarning(product, schedule, DEFAULT_SALE_CHANNELS)).toBeNull();
  });
});
