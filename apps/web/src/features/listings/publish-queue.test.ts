import { describe, expect, it } from "vitest";
import { carriedStores, queueStep } from "./publish-queue";

describe("queueStep", () => {
  it("says the second of five products and the one after it", () => {
    expect(queueStep(["a", "b", "c", "d", "e"], "b")).toEqual({
      position: 2,
      total: 5,
      nextProductId: "c",
    });
  });

  it("has no next product on the last one", () => {
    expect(queueStep(["a", "b"], "b")).toEqual({ position: 2, total: 2, nextProductId: null });
  });

  it("is not a queue for one product, no list or a product outside it", () => {
    expect(queueStep(["a"], "a")).toBeNull();
    expect(queueStep(undefined, "a")).toBeNull();
    expect(queueStep(["a", "b"], "z")).toBeNull();
  });
});

describe("carriedStores", () => {
  it("keeps the stores chosen before that can take the next product", () => {
    expect(carriedStores(["s1", "s2"], ["s2", "s3"])).toEqual(["s2"]);
  });

  it("lets the screen pick when none of them can", () => {
    expect(carriedStores(["s1"], ["s3"])).toBeNull();
    expect(carriedStores(undefined, ["s3"])).toBeNull();
  });
});
