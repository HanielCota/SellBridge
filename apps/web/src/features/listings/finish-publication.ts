import type { QueryClient } from "@tanstack/react-query";

/** The server has committed the listing. Refresh and navigation failures must never resubmit it. */
export async function finishPublication(
  queryClient: Pick<QueryClient, "invalidateQueries">,
  navigate: () => Promise<void>,
) {
  const results = await Promise.allSettled([
    queryClient.invalidateQueries({ queryKey: ["listings"] }, { throwOnError: true }),
    queryClient.invalidateQueries({ queryKey: ["setup-progress"] }, { throwOnError: true }),
  ]);
  try {
    await navigate();
  } catch {
    return "navigation_failed";
  }
  return results.some((result) => result.status === "rejected") ? "refresh_failed" : "done";
}
