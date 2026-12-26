import { describe, expect, it } from "vitest";
import { type LabelWaitRow, waitsForBatchLabel, waitsForSingleLabel } from "./labels-to-print";

function row(patch: Partial<LabelWaitRow> = {}): LabelWaitRow {
  return {
    status: "accepted",
    marketplace: "mercado_livre",
    resellerLabelFormat: null,
    labelState: "pending",
    orderStatus: "paid",
    preparationHold: null,
    ...patch,
  };
}

describe("waitsForBatchLabel", () => {
  it("takes an accepted Mercado Livre parcel whose label never printed", () => {
    expect(waitsForBatchLabel(row())).toBe(true);
    expect(waitsForBatchLabel(row({ status: "picking", labelState: "late" }))).toBe(true);
  });

  it("leaves out a printed label, a parcel already ready and one without a channel label", () => {
    expect(waitsForBatchLabel(row({ labelState: "printed" }))).toBe(false);
    expect(waitsForBatchLabel(row({ status: "ready" }))).toBe(false);
    expect(waitsForBatchLabel(row({ labelState: null }))).toBe(false);
  });

  it("leaves out a parcel waiting for its release or of a sale not released", () => {
    expect(waitsForBatchLabel(row({ status: "forwarded" }))).toBe(false);
    expect(waitsForBatchLabel(row({ preparationHold: "payment" }))).toBe(false);
    expect(waitsForBatchLabel(row({ orderStatus: "cancelled" }))).toBe(false);
  });
});

describe("waitsForBatchLabel by channel", () => {
  it("takes Mercado Livre and Shopee parcels into the batch print", () => {
    expect(waitsForBatchLabel(row())).toBe(true);
    expect(waitsForBatchLabel(row({ marketplace: "shopee" }))).toBe(true);
    expect(waitsForBatchLabel(row({ marketplace: "tiktok_shop" }))).toBe(false);
  });
});

describe("waitsForSingleLabel", () => {
  it("takes a TikTok Shop parcel, never a Mercado Livre or Shopee one", () => {
    expect(waitsForSingleLabel(row({ marketplace: "tiktok_shop" }))).toBe(true);
    expect(waitsForSingleLabel(row({ marketplace: "shopee" }))).toBe(false);
    expect(waitsForSingleLabel(row())).toBe(false);
  });
});

describe("a label the reseller sent", () => {
  it("joins the batch even on a TikTok Shop sale, whose own label prints one at a time", () => {
    const sent = row({ marketplace: "tiktok_shop", resellerLabelFormat: "pdf" });

    expect(waitsForBatchLabel(sent)).toBe(true);
    expect(waitsForSingleLabel(sent)).toBe(false);
  });
});
