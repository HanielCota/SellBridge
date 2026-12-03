import { type ReactNode, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { FORWARD_STEP_TITLES, type ForwardStepId } from "@/features/fulfillment/forward-steps";
import { cn } from "@/lib/utils";

/** "Etapa 2 de 5 · Destinatário" and one bar per step, the done ones filled (as the manual sale). */
function StepProgress({
  steps,
  current,
}: {
  steps: readonly ForwardStepId[];
  current: ForwardStepId;
}) {
  const index = steps.indexOf(current);
  return (
    <div className="space-y-2">
      <div className="flex gap-1.5" aria-hidden="true">
        {steps.map((step, stepIndex) => (
          <span key={step} className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
            <span
              className={cn(
                "motion-step-fill block h-full origin-left rounded-full bg-selected",
                stepIndex <= index ? "scale-x-100" : "scale-x-0",
              )}
            />
          </span>
        ))}
      </div>
      <p className="text-footnote font-medium text-muted-foreground">
        Etapa {index + 1} de {steps.length}
      </p>
    </div>
  );
}

/**
 * One step of the forward window: progress, the question, its content and the way on. The heading
 * takes the focus when the step opens, so a screen reader announces where the reseller is.
 */
export function ForwardStepFrame({
  steps,
  current,
  question,
  children,
  footer,
}: {
  steps: readonly ForwardStepId[];
  current: ForwardStepId;
  question: string;
  children: ReactNode;
  footer: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  // The first step opens with the window: moving the focus there would jump the page.
  const shown = useRef(current);
  useEffect(() => {
    if (shown.current === current) {
      return;
    }
    shown.current = current;
    heading.current?.focus();
  }, [current]);
  return (
    <section className="space-y-4" aria-labelledby="forward-step-title">
      <StepProgress steps={steps} current={current} />
      <div className="space-y-1">
        <h3
          id="forward-step-title"
          ref={heading}
          tabIndex={-1}
          className="text-lg font-semibold outline-none"
        >
          {FORWARD_STEP_TITLES[current]}
        </h3>
        <p className="text-sm text-muted-foreground">{question}</p>
      </div>
      {children}
      {footer}
    </section>
  );
}

/** "Voltar" on the left, the step's one primary button under the thumb (full width on a phone). */
export function StepFooter({
  onBack,
  children,
}: {
  onBack: (() => void) | null;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:items-center">
      {onBack === null ? null : (
        <Button type="button" variant="ghost" className="w-full sm:w-auto" onClick={onBack}>
          Voltar
        </Button>
      )}
      <div className="flex flex-col gap-2 sm:ms-auto sm:flex-row">{children}</div>
    </div>
  );
}

/**
 * The step's "Continuar": checks the step first, so a problem shows before moving on. Discreet
 * when the step has another main button (the label import before the label is read).
 */
export function ContinueButton({
  onContinue,
  secondary = false,
  label = "Continuar",
}: {
  onContinue: () => void;
  secondary?: boolean;
  label?: string;
}) {
  return (
    <Button
      type="button"
      variant={secondary ? "outline" : "default"}
      className="w-full sm:w-auto"
      onClick={onContinue}
    >
      {label}
    </Button>
  );
}
