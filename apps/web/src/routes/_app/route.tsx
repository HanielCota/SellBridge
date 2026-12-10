import type { QueryClient } from "@tanstack/react-query";
import {
  createFileRoute,
  Outlet,
  redirect,
  retainSearchParams,
  useRouterState,
} from "@tanstack/react-router";
import { AppShell } from "@/components/layout/app-sidebar/app-sidebar";
import { useAppNavigation } from "@/components/layout/use-app-navigation";
import { ImpersonationBanner } from "@/components/layout/impersonation-banner";
import { SupportLauncher } from "@/components/support/support-launcher";
import { PublishProgressFloating } from "@/components/publish-activity/publish-progress-floating";
import { planProfileNavigation } from "@/features/auth/profile-navigation";
import { profileRedirectFor } from "@/features/auth/profile-routes";
import { type AppSession, getAppSession } from "@/features/auth/session.functions";
import { reuseAppSession } from "@/features/auth/session.queries";
import { parseRequestedProfile } from "@/lib/profile-param";
import {
  addProfileToHref,
  forgetTabProfile,
  rememberTabProfile,
  removeProfileFromHref,
  tabProfile,
} from "@/lib/tab-profile";
import { needsTermsAcceptance } from "@/features/onboarding/terms-gate";
import { needsOwnPassword } from "@/features/auth/first-password-gate";
import { ContractReminder } from "@/components/contract-signing/contract-reminder";
import {
  isContractGateFreePath,
  needsContractSigning,
  sessionContractOf,
  showsSigningReminder,
} from "@/features/contract-signing/contract-gate";

/** Every page of the app carries its profile, so each tab keeps its own (see profile-param.ts). */
function validateAppSearch(search: Record<string, unknown>): { perfil?: string } {
  const profile = parseRequestedProfile(typeof search.perfil === "string" ? search.perfil : null);
  return profile === null ? {} : { perfil: profile };
}

function isTeamPage(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

export const Route = createFileRoute("/_app")({
  validateSearch: validateAppSearch,
  search: { middlewares: [retainSearchParams(["perfil"])] },
  beforeLoad: async ({ location, search, preload, context }) => {
    const previousProfile = tabProfile();
    // Recorded before any call, so this navigation's calls already carry the new profile; a
    // preload (hovering a link) must not move the profile of the page still on screen.
    if (!preload && search.perfil !== undefined) {
      rememberTabProfile(search.perfil);
    }
    const session = await readAppSession(context.queryClient);
    if (!session) {
      throw redirect({ to: "/login", search: { redirect: location.href } });
    }
    const plan = planProfileNavigation({
      searchProfile: search.perfil,
      sessionProfile: session.profileSlug,
      foreignProfile: session.foreignProfile,
      rememberedProfile: previousProfile,
      isTeamPage: isTeamPage(location.pathname),
    });
    if (plan.kind === "drop_profile") {
      forgetTabProfile();
      throw redirect({ href: removeProfileFromHref(location.href), replace: true });
    }
    if (plan.kind === "foreign_profile") {
      throw redirect({ to: "/outro-perfil", replace: true });
    }
    if (plan.kind === "add_profile") {
      throw redirect({ href: addProfileToHref(location.href, plan.slug), replace: true });
    }
    // Before the redirects below: the next navigation no longer sees the profile move.
    if (plan.clearCache && !preload) {
      context.queryClient.removeQueries();
    }
    // Same as Loja Pronta: a student on the provisional password picks her own before anything.
    if (needsOwnPassword(session)) {
      throw redirect({ to: "/criar-senha", search: { redirect: location.href } });
    }
    // Item 26.a (L4): the Google sign-up and a new version of the terms land here too.
    if (needsTermsAcceptance(session)) {
      throw redirect({ to: "/aceitar-termos", search: { redirect: location.href } });
    }
    // Contracts, section 1: a new profile, or a seller past the 30 days, signs before anything.
    if (needsContractSigning(session, isContractGateFreePath(location.pathname))) {
      throw redirect({
        to: "/assinar-contrato",
        search: { redirect: location.href, perfil: session.profileSlug ?? undefined },
      });
    }
    // The kind is the tab's profile: a supplier tab and a seller tab of one account each stay
    // on their own screens.
    const profileHome = profileRedirectFor(session.profileKind, location.pathname);
    if (profileHome !== null) {
      throw redirect({ href: addProfileToHref(profileHome, session.profileSlug) });
    }
    return { session };
  },
  component: AppLayout,
});

/** Only a browser tab reuses the session: the server render resolves the profile from its URL. */
function readAppSession(queryClient: QueryClient): Promise<AppSession | null> {
  if (typeof window === "undefined") {
    return getAppSession();
  }
  return reuseAppSession(queryClient, tabProfile(), () => getAppSession());
}

function AppLayout() {
  const { session } = Route.useRouteContext();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const navigation = useAppNavigation({
    user: session.user,
    adminMode: session.adminMode,
    profileKind: session.profileKind,
    profiles: session.profiles,
    teamOnly: session.teamOnly,
    buyerQuestionsEnabled: session.buyerQuestionsEnabled,
    isDeveloper: session.isDeveloper,
  });
  const shell = {
    user: session.user,
    adminMode: session.adminMode,
    profileKind: session.profileKind,
    state: navigation,
  };
  return (
    <div className="min-h-svh bg-background">
      {session.impersonatedBy ? (
        <ImpersonationBanner
          customerName={session.user.name}
          endsAt={session.impersonationEndsAt}
        />
      ) : null}
      <AppShell {...shell}>
        <AppPage session={session} pathname={pathname} />
        {/* In admin mode the team is answering tickets, so the support button stays out of the way. */}
        {session.teamOnly || session.adminMode ? null : (
          <SupportLauncher unread={navigation.counts.supportReplies} kind={session.profileKind} />
        )}
        {session.adminMode || session.profileKind !== "seller" ? null : (
          <PublishProgressFloating userId={session.user.id} />
        )}
      </AppShell>
    </div>
  );
}

function AppPage({ session, pathname }: { session: AppSession; pathname: string }) {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-[1440px] space-y-8 px-4 pt-3 pb-28 md:px-8 md:pb-32"
    >
      {showsSigningReminder(session, isTeamPage(pathname)) ? (
        <ContractReminder contract={sessionContractOf(session)} profileKind={session.profileKind} />
      ) : null}
      <Outlet />
    </main>
  );
}
