import { ArrowRightIcon } from "@/components/icons/solar";
import { Link, useRouterState } from "@tanstack/react-router";
import { Icon } from "@/components/icons/icon";
import { ResendVerificationButton } from "@/components/onboarding/resend-verification-button";
import { Button } from "@/components/ui/button";
import type { SetupStep } from "@/features/onboarding/setup-progress";

const ACTION_CLASS_NAME = "h-auto min-h-9 w-fit max-w-full py-2 text-center whitespace-normal";

/**
 * Opens the details step inside the setup flow, which remembers the page it was
 * opened from and comes back to it once no step is left.
 */
function ProfileStepAction({ step, done }: { step: SetupStep; done: boolean }) {
  const here = useRouterState({ select: (state) => state.location.href });
  return (
    <Button asChild variant={done ? "outline" : "default"} className={ACTION_CLASS_NAME}>
      <Link
        to="/onboarding"
        search={{
          step: "details",
          flow: done ? undefined : "setup",
          from: done ? undefined : here,
        }}
      >
        {done ? "Editar dados" : step.cta}
        <Icon icon={ArrowRightIcon} aria-hidden="true" />
      </Link>
    </Button>
  );
}

/** The button of the step in focus: the e-mail step resends the link, the others open their page. */
export function SetupStepAction({ step, done = false }: { step: SetupStep; done?: boolean }) {
  if (step.key === "hasVerifiedEmail") {
    return <ResendVerificationButton label={step.cta} className={ACTION_CLASS_NAME} />;
  }
  if (step.key === "hasHolder") {
    return <ProfileStepAction step={step} done={done} />;
  }
  return (
    <Button asChild className={ACTION_CLASS_NAME}>
      <Link to={step.to}>
        {step.cta}
        <Icon icon={ArrowRightIcon} aria-hidden="true" />
      </Link>
    </Button>
  );
}
