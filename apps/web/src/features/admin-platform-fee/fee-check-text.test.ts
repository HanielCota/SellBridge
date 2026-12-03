import { describe, expect, it } from "vitest";
import { arrivedFeeCents, parcelFeeSituation, supplierFeeSituation } from "./fee-check-text";

const totals = {
  soldCents: 10_000,
  expectedFeeCents: 400,
  receivedFeeCents: 400,
  awaitingFeeCents: 0,
  missingFeeCents: 0,
  problemCount: 0,
  uncheckedCount: 0,
};

describe("parcelFeeSituation", () => {
  it("names the day a received share was credited", () => {
    const situation = parcelFeeSituation({ verdict: "received", splitCreditDate: "2026-11-05" });

    expect(situation).toEqual({ label: "Recebida em 05/11/2026", tone: "success", detail: null });
  });

  it("says what to do when the supplier took the charge as cash", () => {
    const situation = parcelFeeSituation({ verdict: "cash", splitCreditDate: null });

    expect(situation.label).toBe("Recebida em dinheiro");
    expect(situation.tone).toBe("danger");
    expect(situation.detail).toContain("cobre a taxa");
  });

  it("tells a parcel not checked yet apart from a problem", () => {
    const situation = parcelFeeSituation({ verdict: null, splitCreditDate: null });

    expect(situation).toMatchObject({ label: "Ainda não conferida", tone: "neutral" });
  });

  it("shows a share on its way as information, not as an alarm", () => {
    const situation = parcelFeeSituation({ verdict: "awaiting", splitCreditDate: null });

    expect(situation).toEqual({ label: "A receber", tone: "info", detail: null });
  });
});

describe("supplierFeeSituation", () => {
  it("counts the parcels with a problem first", () => {
    expect(supplierFeeSituation({ ...totals, problemCount: 2, uncheckedCount: 1 })).toMatchObject({
      label: "2 parcelas com problema",
      tone: "danger",
    });
  });

  it("counts the parcels not checked yet when nothing is wrong", () => {
    expect(supplierFeeSituation({ ...totals, uncheckedCount: 1 }).label).toBe(
      "1 parcela sem conferir",
    );
  });

  it("says all is right when every share arrived or is on its way", () => {
    expect(supplierFeeSituation(totals)).toEqual({
      label: "Tudo certo",
      tone: "success",
      detail: null,
    });
  });
});

describe("arrivedFeeCents", () => {
  it("counts a cash charge's cancelled share as nothing arrived", () => {
    expect(arrivedFeeCents({ verdict: "cash", receivedFeeCents: 400 })).toBe(0);
  });

  it("shows what a lower share really brought", () => {
    expect(arrivedFeeCents({ verdict: "lower", receivedFeeCents: 300 })).toBe(300);
  });

  it("shows nothing before the parcel was checked", () => {
    expect(arrivedFeeCents({ verdict: null, receivedFeeCents: null })).toBeNull();
  });
});
