import { ArrowLeft02Icon } from "@hugeicons/core-free-icons";
import { Icon } from "@/components/icons/icon";
import type { OnboardingProfile } from "@sellbridge/database/repositories";
import { internalPathSchema, optionalParameter } from "@sellbridge/shared/schemas";
import { isProductSourceSetupComplete } from "@sellbridge/shared/product-sources";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import { PageHeader } from "@/components/layout/page-header";
import { CARD_WITH_TOP_CAP_PADDING, CardTopCap } from "@/components/onboarding/card-top-cap";
import { HolderForm } from "@/components/onboarding/holder-form";
import { ProductSourceChoice } from "@/components/onboarding/product-source-choice";
import { EditOnboardingProfile } from "@/components/onboarding/edit-profile";
import { StepProgress } from "@/components/region/billing-holder";
import { Button } from "@/components/ui/button";
import { getOnboardingProfile } from "@/features/onboarding/onboarding.functions";
import { findNextStep, SETUP_STEPS, setupStepExit } from "@/features/onboarding/setup-progress";
import { setupProgressQueryOptions } from "@/features/reports/reports.queries";

const onboardingSearchSchema = z.object({
  redirect: internalPathSchema,
  // The page the setup flow was started from: once no step is left, the reseller goes back there.
  from: internalPathSchema,
  step: z.enum(["details", "supplier"]).optional(),
  flow: optionalParameter(z.literal("setup")),
});

export const Route = createFileRoute("/_app/onboarding")({
  validateSearch: onboardingSearchSchema,
  head: () => ({ meta: [{ title: "Meu cadastro | SellBridge" }] }),
  loader: () => getOnboardingProfile(),
  component: OnboardingPage,
});

const SIGNUP_STEPS = [{ title: "Seus dados" }, { title: "Fornecedor" }] as const;

/** Minutes of the two steps of this page, from the setup estimates (item 26.c). */
const SIGNUP_MINUTES = SETUP_STEPS.filter(
  (step) => step.key === "hasHolder" || step.key === "hasSupplier",
).reduce((total, step) => total + step.estimatedMinutes, 0);

function OnboardingPage() {
  const profile = Route.useLoaderData();
  const { step } = Route.useSearch();
  if (step !== undefined) {
    return <OnboardingStepEditor key={step} step={step} profile={profile} />;
  }
  if (
    profile.holder !== null &&
    isProductSourceSetupComplete(
      profile.productSourceMode,
      profile.starterSupplier?.active === true,
    )
  ) {
    return <EditOnboardingProfile holder={profile.holder} profile={profile} />;
  }
  return <FirstVisit profile={profile} />;
}

/** Each dashboard card opens its own editable step, including a partially completed setup. */
function OnboardingStepEditor({
  step,
  profile,
}: {
  step: "details" | "supplier";
  profile: OnboardingProfile;
}) {
  const finish = useFinishOnboarding();
  const backFromSupplier = useBackFromSupplier();
  const { flow } = Route.useSearch();
  const router = useRouter();
  const [saved, setSaved] = useState(false);
  return (
    <div className={`mx-auto w-full space-y-6 ${step === "supplier" ? "max-w-6xl" : "max-w-3xl"}`}>
      {step === "details" ? (
        <Button asChild variant="ghost">
          <Link to="/dashboard">
            <Icon icon={ArrowLeft02Icon} aria-hidden="true" />
            Voltar à Visão geral
          </Link>
        </Button>
      ) : null}
      <PageHeader
        title={step === "details" ? "Seus dados" : "Seu fornecedor"}
        description="Confira os dados salvos. Você pode voltar e editar quando quiser."
      />
      <section
        className={`surface-card space-y-5 rounded-3xl bg-card ${step === "supplier" ? CARD_WITH_TOP_CAP_PADDING : "p-5 sm:p-8"}`}
      >
        {step === "supplier" ? <CardTopCap /> : null}
        {step === "details" ? (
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
        ) : (
          <ProductSourceChoice profile={profile} onSaved={finish} onBack={backFromSupplier} />
        )}
      </section>
    </div>
  );
}

/** In the setup flow the supplier step goes back to the details; outside it, to the overview. */
function useBackFromSupplier() {
  const { flow, redirect, from } = Route.useSearch();
  const navigate = useNavigate();
  return () => {
    if (flow === "setup") {
      void navigate({ to: "/onboarding", search: { step: "details", flow, redirect, from } });
      return;
    }
    void navigate({ to: "/dashboard" });
  };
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
        hasSupplier: search.step === "supplier" || progress.hasSupplier,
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

/**
 * Saves the holder and product sources independently so returning resumes the unfinished step.
 */
function FirstVisit({ profile }: { profile: OnboardingProfile }) {
  const finish = useFinishOnboarding();
  const [step, setStep] = useState(profile.holder === null ? 0 : 1);
  const [holder, setHolder] = useState(profile.holder);
  return (
    <div className={`mx-auto w-full space-y-6 ${step === 1 ? "max-w-6xl" : "max-w-3xl"}`}>
      <PageHeader
        title="Seus dados e seu fornecedor"
        description={`Leva uns ${SIGNUP_MINUTES} minutos.`}
      />
      <section
        aria-label="Cadastro"
        className={`surface-card space-y-5 rounded-3xl bg-card ${step === 1 ? CARD_WITH_TOP_CAP_PADDING : "p-5 sm:p-8"}`}
      >
        {step === 1 ? <CardTopCap /> : null}
        <StepProgress steps={SIGNUP_STEPS} current={step} />
        {step === 0 ? (
          <HolderForm
            holder={holder}
            submitLabel="Continuar"
            onSaved={(saved) => {
              setHolder(saved);
              setStep(1);
            }}
          />
        ) : (
          <ProductSourceChoice profile={profile} onSaved={finish} onBack={() => setStep(0)} />
        )}
      </section>
    </div>
  );
}
