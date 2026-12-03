import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "../testing/fixtures.ts";
import { withErpRefreshLock } from "./erp-refresh-lock.ts";

const lockDatabase = createTestDatabase();

afterAll(async () => {
  await lockDatabase.$client.end();
});

const noop = (): void => {};

/** A promise the test settles by hand, to keep the first renewal inside the lock. */
function handSettled() {
  let resolve = noop;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve: () => resolve() };
}

describe("withErpRefreshLock", () => {
  it("makes a second renewal of the same account wait for the first one to finish", async () => {
    const account = { kind: "supplier" as const, connectionId: randomUUID() };
    const steps: string[] = [];
    const firstInside = handSettled();
    const releaseFirst = handSettled();

    const first = withErpRefreshLock(lockDatabase, account, async () => {
      steps.push("first started");
      firstInside.resolve();
      await releaseFirst.promise;
      steps.push("first saved");
    });
    await firstInside.promise;
    const second = withErpRefreshLock(lockDatabase, account, async () => {
      steps.push("second started");
    });
    await new Promise((settle) => setTimeout(settle, 200));
    releaseFirst.resolve();
    await Promise.all([first, second]);

    expect(steps).toEqual(["first started", "first saved", "second started"]);
  });

  it("lets renewals of different accounts run at the same time", async () => {
    const releaseFirst = handSettled();
    const steps: string[] = [];

    const first = withErpRefreshLock(
      lockDatabase,
      { kind: "supplier", connectionId: randomUUID() },
      async () => {
        await releaseFirst.promise;
        steps.push("first saved");
      },
    );
    await withErpRefreshLock(
      lockDatabase,
      { kind: "reseller", connectionId: randomUUID() },
      async () => {
        steps.push("other account done");
      },
    );
    releaseFirst.resolve();
    await first;

    expect(steps).toEqual(["other account done", "first saved"]);
  });
});
