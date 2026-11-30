import { describe, expect, it } from "vitest";
import { CONNECTION_ERROR_MESSAGE, UNEXPECTED_ERROR_MESSAGE } from "@/lib/errors";
import {
  onlySupplierToPreselect,
  SAVED_BUT_STUCK_MESSAGE,
  saveThenContinue,
} from "./supplier-step";

const STOCK = { id: "stock" };
const OTHER = { id: "other" };

describe("saveThenContinue", () => {
  it("continues when saving and the next step both work", async () => {
    const outcome = await saveThenContinue(
      () => Promise.resolve(),
      () => Promise.resolve(),
    );

    expect(outcome).toEqual({ kind: "continued" });
  });

  it("keeps the step open for a retry when the next step fails after saving", async () => {
    const outcome = await saveThenContinue(
      () => Promise.resolve(),
      () => Promise.reject(new TypeError("Failed to fetch")),
    );

    expect(outcome).toEqual({ kind: "saved_not_continued", message: SAVED_BUT_STUCK_MESSAGE });
  });

  it("says why the supplier was not saved", async () => {
    const outcome = await saveThenContinue(
      () => Promise.reject(new Error("Fornecedor não encontrado ou inativo.")),
      () => Promise.resolve(),
    );

    expect(outcome).toEqual({
      kind: "not_saved",
      message: "Fornecedor não encontrado ou inativo.",
    });
  });

  it("hides a browser error behind the friendly message", async () => {
    const outcome = await saveThenContinue(
      () => Promise.reject(new TypeError("Cannot read properties of undefined (reading 'id')")),
      () => Promise.resolve(),
    );

    expect(outcome).toEqual({ kind: "not_saved", message: UNEXPECTED_ERROR_MESSAGE });
  });

  it("asks to check the internet when saving never reached the server", async () => {
    const outcome = await saveThenContinue(
      () => Promise.reject(new TypeError("Failed to fetch")),
      () => Promise.resolve(),
    );

    expect(outcome).toEqual({ kind: "not_saved", message: CONNECTION_ERROR_MESSAGE });
  });
});

describe("onlySupplierToPreselect", () => {
  it("picks the only supplier when nothing is chosen", () => {
    expect(onlySupplierToPreselect([STOCK], null, false)).toBe(STOCK);
  });

  it("keeps the reseller's own choice", () => {
    expect(onlySupplierToPreselect([STOCK], "saved-elsewhere", false)).toBeNull();
  });

  it("does not pick when there is more than one supplier", () => {
    expect(onlySupplierToPreselect([STOCK, OTHER], null, false)).toBeNull();
  });

  it("does not pick from a filtered search", () => {
    expect(onlySupplierToPreselect([STOCK], null, true)).toBeNull();
  });

  it("does not pick from an empty list", () => {
    expect(onlySupplierToPreselect([], null, false)).toBeNull();
  });
});
