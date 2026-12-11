import { describe, expect, it } from "vitest";
import { createSupplierAutoAcceptProcessor } from "./supplier-auto-accept.ts";

describe("createSupplierAutoAcceptProcessor", () => {
  it("counts the parcels the round accepted", async () => {
    const process = createSupplierAutoAcceptProcessor({ acceptReleased: async () => ["a", "b"] });

    const result = await process();

    expect(result).toEqual({ accepted: 2 });
  });

  it("reports nothing accepted when every parcel is still held", async () => {
    const process = createSupplierAutoAcceptProcessor({ acceptReleased: async () => [] });

    const result = await process();

    expect(result).toEqual({ accepted: 0 });
  });

  it("fails the round when the database fails, so the queue retries it", async () => {
    const process = createSupplierAutoAcceptProcessor({
      acceptReleased: async () => {
        throw new Error("connection lost");
      },
    });

    await expect(process()).rejects.toThrow("connection lost");
  });
});
