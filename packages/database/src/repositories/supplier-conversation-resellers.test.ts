import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "../testing/fixtures.ts";
import { withSupplierNoticeLock } from "./supplier-conversation-resellers.ts";

const database = createTestDatabase();

afterAll(async () => {
  await database.$client.end();
});

const noop = (): void => {};

/** A promise the test settles by hand, to keep the first notice inside the lock. */
function handSettled() {
  let resolve = noop;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve: () => resolve() };
}

describe("withSupplierNoticeLock", () => {
  // Regression: two notices sent at once both passed the one-minute check and reached every
  // store twice.
  it("makes a second notice of the same person wait for the first one to finish", async () => {
    const authorId = randomUUID();
    const steps: string[] = [];
    const firstInside = handSettled();
    const releaseFirst = handSettled();

    const first = withSupplierNoticeLock(database, authorId, async () => {
      steps.push("first checked");
      firstInside.resolve();
      await releaseFirst.promise;
      steps.push("first sent");
    });
    await firstInside.promise;
    const second = withSupplierNoticeLock(database, authorId, async () => {
      steps.push("second checked");
    });
    await new Promise((settle) => setTimeout(settle, 200));
    releaseFirst.resolve();
    await Promise.all([first, second]);

    expect(steps).toEqual(["first checked", "first sent", "second checked"]);
  });

  it("lets notices of different people run at the same time", async () => {
    const releaseFirst = handSettled();
    const steps: string[] = [];

    const first = withSupplierNoticeLock(database, randomUUID(), async () => {
      await releaseFirst.promise;
      steps.push("first sent");
    });
    await withSupplierNoticeLock(database, randomUUID(), async () => {
      steps.push("other person sent");
    });
    releaseFirst.resolve();
    await first;

    expect(steps).toEqual(["other person sent", "first sent"]);
  });
});
