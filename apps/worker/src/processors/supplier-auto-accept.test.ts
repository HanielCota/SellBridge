import { describe, expect, it } from "vitest";
import { createSupplierAutoAcceptProcessor } from "./supplier-auto-accept.ts";

const nothing = async (): Promise<string[]> => [];

describe("createSupplierAutoAcceptProcessor", () => {
  it("counts the parcels the round accepted", async () => {
    const process = createSupplierAutoAcceptProcessor({
      acceptReleased: async () => ["a", "b"],
      cancelOverdueOutOfStock: nothing,
    });

    const result = await process();

    expect(result).toEqual({ accepted: 2, cancelled: 0 });
  });

  it("reports nothing accepted when every parcel is still held", async () => {
    const process = createSupplierAutoAcceptProcessor({
      acceptReleased: nothing,
      cancelOverdueOutOfStock: nothing,
    });

    const result = await process();

    expect(result).toEqual({ accepted: 0, cancelled: 0 });
  });

  it("counts the out-of-stock parcels cancelled past their deadline", async () => {
    const process = createSupplierAutoAcceptProcessor({
      acceptReleased: nothing,
      cancelOverdueOutOfStock: async () => ["late"],
    });

    const result = await process();

    expect(result).toEqual({ accepted: 0, cancelled: 1 });
  });

  it("fails the round when the database fails, so the queue retries it", async () => {
    const process = createSupplierAutoAcceptProcessor({
      acceptReleased: async () => {
        throw new Error("connection lost");
      },
      cancelOverdueOutOfStock: nothing,
    });

    await expect(process()).rejects.toThrow("connection lost");
  });
});
