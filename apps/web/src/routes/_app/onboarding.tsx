import type { OnboardingProfile } from "@sellbridge/database/repositories";
import { internalPathSchema, optionalParameter } from "@sellbridge/shared/schemas";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { HolderForm } from "@/components/onboarding/holder-form";
import { EditOnboardingProfile } from "@/components/onboarding/edit-profile";
import { getOnboardingProfile } from "@/features/onboarding/onboarding.functions";
import { findNextStep, SETUP_STEPS, setupStepExit } from "@/features/onboarding/setup-progress";
import { setupProgressQueryOptions } from "@/features/reports/reports.queries";

const onboardingSearchSchema = z.object({
  redirect: internalPathSchema,
  // The page the setup flow was started from: once no step is left, the reseller goes back there.
  from: internalPathSchema,
  step: z.enum(["details"]).optional(),
  flow: optionalParameter(z.literal("setup")),
});

export const Route = createFileRoute("/_app/onboarding")({
  validateSearch: onboardingSearchSchema,
  head: () => ({ meta: [{ title: "Meu cadastro | SellBridge" }] }),
  loader: () => getOnboardingProfile(),
  component: OnboardingPage,
});

/** Minutes of this page's step, from the setup estimates (item 26.c). */
const SIGNUP_MINUTES = SETUP_STEPS.filter((step) => step.key === "hasHolder").reduce(
  (total, step) => total + step.estimatedMinutes,
  0,
);

function OnboardingPage() {
  const profile = Route.useLoaderData();
  const { step } = Route.useSearch();
  if (step !== undefined) {
    return <OnboardingStepEditor key={step} step={step} profile={profile} />;
  }
  if (profile.holder !== null) {
    return <EditOnboardingProfile holder={profile.holder} />;
  }
  return <FirstVisit />;
}

/** Each dashboard card opens its own editable step, including a partially completed setup. */
function OnboardingStepEditor({ step, profile }: { step: "details"; profile: OnboardingProfile }) {
  const finish = useFinishOnboarding();
  const { flow } = Route.useSearch();
  const router = useRouter();
  const [saved, setSaved] = useState(false);
  return (
    <div key={step} className="mx-auto w-full max-w-2xl space-y-6">
      <PageHeader
        back={<BackLink to="/dashboard" label="Voltar à Visão geral" />}
        title="Seus dados"
        description="Confira os dados salvos. Você pode voltar e editar quando quiser."
      />
      <section className="surface-card space-y-5 rounded-3xl bg-card p-5 sm:p-8">
        <HolderForm
          holder={profile.holder}
          submitLabel={saved ? "Dados salvos" : "Salvar dados"}
          onSaved={async () => {
            if (flow === "setup") {
              await finish();
              return;
            }
            await router.invalidate();
            setSaved(true);
          }}
        />
      </section>
    </div>
  );
}

/** After saving, the next setup step: the stores while there is none, else the catalog. */
function useFinishOnboarding() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  return async function finish() {
    // Settle the saved profile before navigating; a background reload can leave old form data.
    const options = setupProgressQueryOptions();
    await queryClient.cancelQueries({ queryKey: options.queryKey, exact: true });
    const [, progress] = await Promise.all([
      router.invalidate({ sync: true }),
      queryClient.fetchQuery({ ...options, staleTime: 0 }),
    ]);
    if (search.flow === "setup" && search.redirect === undefined) {
      const next = findNextStep({
        ...progress,
        hasHolder: search.step === "details" || progress.hasHolder,
      });
      const exit = setupStepExit(next, search.from);
      if (exit.kind === "profileStep") {
        // A new step is a new page: start it at the top, where the setup progress is.
        await navigate({
          to: "/onboarding",
          search: { step: exit.step, flow: "setup", from: search.from },
          resetScroll: true,
        });
        return;
      }
      if (exit.kind === "page") {
        await navigate({ to: exit.to });
        return;
      }
      await navigate({ href: exit.href });
      return;
    }
    await navigate({
      to:
        search.redirect ??
        (search.step ? "/dashboard" : progress.hasStore ? "/catalogo" : "/lojas"),
    });
  };
}

/** The first visit: the reseller's details, then the next setup step (the stores). */
function FirstVisit() {
  const finish = useFinishOnboarding();
  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <PageHeader
        title="Seus dados"
        description={
          SIGNUP_MINUTES === 1 ? "Leva 1 minuto." : `Leva uns ${SIGNUP_MINUTES} minutos.`
        }
      />
      <section
        aria-label="Cadastro"
        className="surface-card space-y-5 rounded-3xl bg-card p-5 sm:p-8"
      >
        <HolderForm holder={null} submitLabel="Continuar" onSaved={finish} />
      </section>
    </div>
  );
}
