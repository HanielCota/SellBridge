import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { PAGE_BUILD } from "./app-version";
import { sessionReloadMemory, staleBuildOutcome } from "./stale-build-reload";
import { fetchServedBuild, VERSION_QUERY_KEY } from "./use-outdated-page";

/** `checking` until the server's build is known, and while a reload is on its way. */
export type StaleBuildState = "checking" | "current" | "ask";

/**
 * Asks the server which build it runs, fresh, and reloads once when a deploy replaced this
 * page's code. An unreachable server is a normal error, never a reason to reload.
 */
export async function recoverStaleBuild(
  queryClient: QueryClient,
  memory: ReturnType<typeof sessionReloadMemory>,
  reload: () => void,
): Promise<StaleBuildState> {
  const served = await queryClient
    .fetchQuery({ queryKey: VERSION_QUERY_KEY, queryFn: fetchServedBuild, staleTime: 0 })
    .catch(() => null);
  const outcome = staleBuildOutcome(PAGE_BUILD, served, memory);
  if (outcome === "reload") {
    reload();
    return "checking";
  }
  return outcome;
}

/**
 * For a page that broke: when a deploy replaced its code (old chunks, server functions that no
 * longer exist), it reloads once by itself. The broken page has nothing left to lose, unlike the
 * header notice that leaves the reload to the person.
 */
export function useStaleBuildRecovery(): StaleBuildState {
  const queryClient = useQueryClient();
  const [state, setState] = useState<StaleBuildState>("checking");
  useEffect(() => {
    let active = true;
    async function check() {
      const next = await recoverStaleBuild(queryClient, sessionReloadMemory(), () =>
        window.location.reload(),
      );
      if (active) setState(next);
    }
    void check();
    return () => {
      active = false;
    };
  }, [queryClient]);
  return state;
}
