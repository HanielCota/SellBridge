import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PAGE_BUILD } from "./app-version";
import { recoverStaleBuild } from "./use-stale-build-recovery";

const NEWER_BUILD = { buildId: "deployed-later", builtAt: "2099-01-01T00:00:00.000Z" };

function memory() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

function serverAnswers(body: unknown) {
  const transport = vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status: 200 })),
  );
  vi.stubGlobal("fetch", transport);
  return transport;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("recoverStaleBuild", () => {
  it("reloads a broken page once after a deploy, then asks instead of looping", async () => {
    serverAnswers(NEWER_BUILD);
    const store = memory();
    const reload = vi.fn<() => void>();

    const first = await recoverStaleBuild(new QueryClient(), store, reload);
    const second = await recoverStaleBuild(new QueryClient(), store, reload);

    expect(first).toBe("checking");
    expect(second).toBe("ask");
    expect(reload).toHaveBeenCalledOnce();
  });

  it("asks the server again instead of trusting an answer cached before the deploy", async () => {
    const transport = serverAnswers(NEWER_BUILD);
    const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    queryClient.setQueryData(["app-version"], PAGE_BUILD);
    const reload = vi.fn<() => void>();

    await recoverStaleBuild(queryClient, memory(), reload);

    expect(transport).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("leaves a normal error alone when the page runs the server's build", async () => {
    serverAnswers(PAGE_BUILD);
    const reload = vi.fn<() => void>();

    expect(await recoverStaleBuild(new QueryClient(), memory(), reload)).toBe("current");
    expect(reload).not.toHaveBeenCalled();
  });

  it("never reloads when the server cannot be reached", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(() => Promise.reject(new TypeError("Failed to fetch"))),
    );
    const reload = vi.fn<() => void>();

    expect(await recoverStaleBuild(new QueryClient(), memory(), reload)).toBe("current");
    expect(reload).not.toHaveBeenCalled();
  });
});
