import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
import { DefaultCatchBoundary } from "@/components/feedback/default-catch-boundary";
import { NotFound } from "@/components/feedback/not-found";
import { shouldRetryQuery } from "@/features/auth/signed-out-error";
import { createSignedOutRecheck } from "@/features/auth/signed-out-recheck";
import { leftForLogin } from "@/features/auth/left-for-login";
import { invalidateWithFreshSession } from "@/features/auth/session.queries";
import { keepScrollOnSamePage } from "@/lib/keep-scroll-on-same-page";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  // The server render already redirects a signed-out request in the layout's guard.
  const onSignedOut = createSignedOutRecheck({
    recheckSession: async () => {
      if (router.isServer) {
        return;
      }
      await router.invalidate();
    },
  });
  const queryClient = new QueryClient({
    queryCache: new QueryCache({ onError: onSignedOut }),
    mutationCache: new MutationCache({ onError: onSignedOut }),
    defaultOptions: {
      queries: { staleTime: 30_000, retry: shouldRetryQuery },
    },
  });
  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    scrollToTopSelectors: ['[data-scroll-restoration-id="staff-main-panel"]'],
    defaultPreload: "intent",
    // QueryClient owns freshness; re-run loaders so a stale preloaded query is refreshed.
    defaultPreloadStaleTime: 0,
    defaultErrorComponent: DefaultCatchBoundary,
    defaultNotFoundComponent: NotFound,
  });
  setupRouterSsrQueryIntegration({ router, queryClient });
  const commitLocation = router.commitLocation;
  router.commitLocation = (next) =>
    commitLocation(keepScrollOnSamePage(next, router.latestLocation.pathname));
  router.invalidate = invalidateWithFreshSession(router.invalidate, queryClient);
  router.subscribe("onResolved", ({ fromLocation, toLocation }) => {
    if (leftForLogin(fromLocation?.pathname, toLocation.pathname)) {
      queryClient.clear();
    }
  });
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
