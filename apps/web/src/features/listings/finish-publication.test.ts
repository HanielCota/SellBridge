import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { finishPublication } from "./finish-publication";

it.each(["listings", "setup-progress"])("advances and reports a failed %s refresh", async (key) => {
  const client = new QueryClient();
  const observer = new QueryObserver(client, {
    queryKey: [key],
    initialData: ["previous"],
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      throw new Error("Cache");
    },
  });
  const unsubscribe = observer.subscribe(() => {});
  const navigate = vi.fn<() => Promise<void>>(async () => {});
  try {
    expect(await finishPublication(client, navigate)).toBe("refresh_failed");
    expect(navigate).toHaveBeenCalledOnce();
  } finally {
    unsubscribe();
    client.clear();
  }
});

it("distinguishes navigation failure after a successful creation", async () => {
  const invalidateQueries = vi.fn<() => Promise<void>>(async () => {});
  const navigate = vi.fn<() => Promise<void>>().mockRejectedValue(new Error("Navigation"));
  expect(await finishPublication({ invalidateQueries }, navigate)).toBe("navigation_failed");
  expect(navigate).toHaveBeenCalledOnce();
});
