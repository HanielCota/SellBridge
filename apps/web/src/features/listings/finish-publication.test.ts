import { expect, it, vi } from "vitest";
import { finishPublication } from "./finish-publication";

it("advances after creation even when the listing cache did not refresh", async () => {
  const invalidateQueries = vi
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(new Error("Cache"))
    .mockResolvedValue(undefined);
  const navigate = vi.fn<() => Promise<void>>(async () => {});
  expect(await finishPublication({ invalidateQueries }, navigate)).toBe("refresh_failed");
  expect(invalidateQueries).toHaveBeenCalledTimes(2);
  expect(navigate).toHaveBeenCalledOnce();
});

it("distinguishes navigation failure after a successful creation", async () => {
  const invalidateQueries = vi.fn<() => Promise<void>>(async () => {});
  const navigate = vi.fn<() => Promise<void>>().mockRejectedValue(new Error("Navigation"));
  expect(await finishPublication({ invalidateQueries }, navigate)).toBe("navigation_failed");
  expect(navigate).toHaveBeenCalledOnce();
});
