import { describe, expect, it } from "vitest";
import { createKeyedSerializer } from "./keyed-serializer.ts";

function pausedTask(log: string[], name: string) {
  let resolveRelease: (() => void) | undefined;
  const released = new Promise<void>((resolve) => {
    resolveRelease = resolve;
  });
  const release = () => resolveRelease?.();
  const task = async () => {
    log.push(`${name} started`);
    await released;
    log.push(`${name} finished`);
    return name;
  };
  return { task, release };
}

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("createKeyedSerializer", () => {
  it("starts a task only after the earlier one with the same key finished", async () => {
    const serialize = createKeyedSerializer();
    const log: string[] = [];
    const first = pausedTask(log, "first");
    const second = pausedTask(log, "second");

    const firstResult = serialize("shopee:store-1", first.task);
    const secondResult = serialize("shopee:store-1", second.task);
    await settle();
    const startedBeforeRelease = [...log];
    first.release();
    second.release();

    expect(await Promise.all([firstResult, secondResult])).toEqual(["first", "second"]);
    expect(startedBeforeRelease).toEqual(["first started"]);
    expect(log).toEqual(["first started", "first finished", "second started", "second finished"]);
  });

  it("runs tasks with different keys at the same time", async () => {
    const serialize = createKeyedSerializer();
    const log: string[] = [];
    const first = pausedTask(log, "first");
    const second = pausedTask(log, "second");

    const results = Promise.all([
      serialize("shopee:store-1", first.task),
      serialize("shopee:store-2", second.task),
    ]);
    await settle();
    const startedBeforeRelease = [...log];
    first.release();
    second.release();
    await results;

    expect(startedBeforeRelease).toEqual(["first started", "second started"]);
  });

  it("lets the next task run after an earlier one failed", async () => {
    const serialize = createKeyedSerializer();

    const failed = serialize("shopee:store-1", async () => {
      throw new Error("Shopee refused");
    });
    const next = serialize("shopee:store-1", async () => "published");

    await expect(failed).rejects.toThrow("Shopee refused");
    await expect(next).resolves.toBe("published");
  });
});
