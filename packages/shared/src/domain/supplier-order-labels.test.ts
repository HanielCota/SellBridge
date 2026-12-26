import { describe, expect, it } from "vitest";
import { type LabelRecord, supplierLabelState } from "./supplier-order-labels.ts";

const record: LabelRecord = {
  marketplace: "mercado_livre",
  status: "accepted",
  labelPrintCount: 0,
  labelWaitingSince: null,
  splitOrder: false,
  manualSale: false,
  resellerLabelFormat: null,
  overdue: false,
};

describe("supplierLabelState", () => {
  it("says pending for a label never emitted within the time", () => {
    expect(supplierLabelState(record)).toBe("pending");
  });

  it("says late for a label never emitted past the dispatch time", () => {
    expect(supplierLabelState({ ...record, overdue: true })).toBe("late");
  });

  it("says printed once the label was emitted, even past the time", () => {
    expect(supplierLabelState({ ...record, labelPrintCount: 2, overdue: true })).toBe("printed");
  });

  it("says waiting while the marketplace has not released the label", () => {
    const waiting = { ...record, labelWaitingSince: new Date("2026-11-04T12:00:00Z") };

    expect(supplierLabelState(waiting)).toBe("waiting");
  });

  it("says late once the dispatch time is over, even if the marketplace was holding it", () => {
    const waiting = { ...record, labelWaitingSince: new Date("2026-11-04T12:00:00Z") };

    expect(supplierLabelState({ ...waiting, overdue: true })).toBe("late");
  });

  it.each(["tiktok_shop", "shopee"])("gives a %s parcel the same label states", (marketplace) => {
    expect(supplierLabelState({ ...record, marketplace })).toBe("pending");
  });

  it("has no label state for other channels", () => {
    expect(supplierLabelState({ ...record, marketplace: "manual" })).toBeNull();
  });

  it("has no label state for a sale the reseller typed in, on any channel", () => {
    const typedIn = { ...record, marketplace: "shopee", manualSale: true };

    expect(supplierLabelState(typedIn)).toBeNull();
    expect(supplierLabelState({ ...typedIn, overdue: true })).toBeNull();
  });

  it("follows the file the reseller sent for a typed sale, also with two suppliers", () => {
    const typedIn = {
      ...record,
      marketplace: "shopee",
      manualSale: true,
      resellerLabelFormat: "pdf",
    } as const;

    expect(supplierLabelState(typedIn)).toBe("pending");
    expect(supplierLabelState({ ...typedIn, splitOrder: true })).toBe("pending");
    expect(supplierLabelState({ ...typedIn, labelPrintCount: 1 })).toBe("printed");
  });

  it("has no label state once the parcel left", () => {
    expect(supplierLabelState({ ...record, status: "shipped" })).toBeNull();
  });

  it("has no marketplace label when the order is split between suppliers", () => {
    expect(supplierLabelState({ ...record, splitOrder: true, overdue: true })).toBeNull();
  });
});
