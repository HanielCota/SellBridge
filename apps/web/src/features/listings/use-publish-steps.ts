import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { type PublishStep, stepAfter, stepBefore } from "./publish-steps";

export function publishStepTitleId(step: PublishStep): string {
  return `publish-step-${step}`;
}

/** The step on screen, kept in the address, and the way to the others. */
export function usePublishSteps(current: PublishStep) {
  const navigate = useNavigate({ from: "/publicacoes/nova" });
  const shown = useRef(current);

  useEffect(() => {
    if (shown.current === current) {
      return;
    }

    shown.current = current;
    // A screen reader hears the new step, and a phone starts it from the top.
    document.getElementById(publishStepTitleId(current))?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, [current]);

  const goTo = (step: PublishStep) =>
    navigate({ search: (previous) => ({ ...previous, passo: step }) });
  const next = stepAfter(current);
  const previous = stepBefore(current);
  return { current, next, previous, goTo };
}

export type PublishSteps = ReturnType<typeof usePublishSteps>;
