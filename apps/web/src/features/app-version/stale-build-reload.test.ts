import { describe, expect, it } from "vitest";
import type { BuildStamp } from "./app-version";
import { STALE_BUILD_RELOAD_KEY_PREFIX, staleBuildOutcome } from "./stale-build-reload";

const PAGE: BuildStamp = { buildId: "old", builtAt: "2026-12-01T10:00:00.000Z" };
const NEWER: BuildStamp = { buildId: "new", builtAt: "2026-12-01T12:00:00.000Z" };

function memory() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

describe("staleBuildOutcome", () => {
  it("reloads once when a deploy replaced the page's build", () => {
    const store = memory();

    const outcome = staleBuildOutcome(PAGE, NEWER, store);

    expect(outcome).toBe("reload");
    expect(store.values.has(`${STALE_BUILD_RELOAD_KEY_PREFIX}new`)).toBe(true);
  });

  it("asks instead of reloading again for the same build, so it never loops", () => {
    const store = memory();
    staleBuildOutcome(PAGE, NEWER, store);

    const outcome = staleBuildOutcome(PAGE, NEWER, store);

    expect(outcome).toBe("ask");
  });

  it("treats the error as a normal one when the page runs the server's build", () => {
    expect(staleBuildOutcome(NEWER, NEWER, memory())).toBe("current");
  });

  it("treats the error as a normal one when the server's build is unknown", () => {
    expect(staleBuildOutcome(PAGE, null, memory())).toBe("current");
  });

  it("asks when the browser blocks storage, since it could not stop a loop", () => {
    expect(staleBuildOutcome(PAGE, NEWER, null)).toBe("ask");
  });

  it("asks when storage refuses to write", () => {
    const full = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };

    expect(staleBuildOutcome(PAGE, NEWER, full)).toBe("ask");
  });
});
