import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { FIRST_PUBLISH_STEP, type PublishStep, stepAfter, stepBefore } from "./publish-steps";

export function publishStepTitleId(step: PublishStep): string {
  return `publish-step-${step}`;
}

/** Takes a screen reader to the new title, and a phone back to the top. */
export function showFromTop(titleId: string): void {
  document.getElementById(titleId)?.focus({ preventScroll: true });
  window.scrollTo({ top: 0 });
}

/** The step on screen, kept in the address, and the way to the others. */
export function usePublishSteps(current: PublishStep) {
  const navigate = useNavigate({ from: "/publicacoes/nova" });
  const shown = useRef(current);
  const opened = useRef(false);

  useEffect(() => {
    if (opened.current) {
      return;
    }

    opened.current = true;
    if (current === FIRST_PUBLISH_STEP) {
      return;
    }

    // A reload empties the form: on a later step she would publish without seeing her text is gone.
    void navigate({
      search: (previous) => ({ ...previous, passo: FIRST_PUBLISH_STEP }),
      replace: true,
    });
  }, [current, navigate]);

  useEffect(() => {
    if (shown.current === current) {
      return;
    }

    shown.current = current;
    showFromTop(publishStepTitleId(current));
  }, [current]);

  const goTo = (step: PublishStep) =>
    navigate({ search: (previous) => ({ ...previous, passo: step }) });
  const next = stepAfter(current);
  const previous = stepBefore(current);
  return { current, next, previous, goTo };
}

export type PublishSteps = ReturnType<typeof usePublishSteps>;
