import type { CSSProperties } from "react";
import { CheckIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { SetupStepAction } from "@/components/onboarding/setup-step-action";
import {
  countDoneSteps,
  findNextStep,
  getSetupSteps,
  remainingSetupMinutes,
  type SetupProgress,
  type SetupStep,
} from "@/features/onboarding/setup-progress";
import { cn } from "@/lib/utils";

const RING_RADIUS = 18;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;
/** Where the fill animation starts: the whole ring empty. */
const RING_STYLE: CSSProperties & Record<"--ring-length", number> = {
  "--ring-length": RING_LENGTH,
};

/** How far the setup went, as a ring with "1/5" inside. */
function ProgressRing({ done, total }: { done: number; total: number }) {
  const offset = RING_LENGTH * (1 - done / total);
  return (
    <svg
      viewBox="0 0 44 44"
      className="size-11 shrink-0"
      role="img"
      aria-label={`${done} de ${total} passos concluídos`}
    >
      <circle
        cx="22"
        cy="22"
        r={RING_RADIUS}
        fill="none"
        strokeWidth="4"
        className="stroke-muted"
      />
      <circle
        cx="22"
        cy="22"
        r={RING_RADIUS}
        fill="none"
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray={RING_LENGTH}
        strokeDashoffset={offset}
        transform="rotate(-90 22 22)"
        style={RING_STYLE}
        className="overview-ring stroke-brand-mark transition-[stroke-dashoffset] duration-500 motion-reduce:transition-none"
      />
      <text
        x="22"
        y="26"
        textAnchor="middle"
        className="fill-foreground text-[11px] font-semibold tabular-nums"
      >
        {done}/{total}
      </text>
    </svg>
  );
}

type StepState = "done" | "now" | "later";

function StepMarker({ state }: { state: StepState }) {
  return (
    <span
      className={cn(
        "mt-0.5 flex size-[22px] shrink-0 items-center justify-center rounded-full border-[1.5px]",
        state === "done" && "border-brand bg-brand text-primary-foreground",
        state === "now" && "border-brand-mark ring-4 ring-brand/15",
        state === "later" && "border-foreground/15",
      )}
    >
      {state === "done" ? (
        <Icon icon={CheckIcon} className="overview-check size-3" aria-hidden="true" />
      ) : null}
    </span>
  );
}

function stepStateOf(progress: SetupProgress, step: SetupStep, next: SetupStep): StepState {
  if (progress[step.key]) return "done";
  return step.key === next.key ? "now" : "later";
}

function ChecklistStep({ step, state }: { step: SetupStep; state: StepState }) {
  const editable = state === "done" && (step.key === "hasHolder" || step.key === "hasSupplier");
  return (
    <li
      aria-current={state === "now" ? "step" : undefined}
      className={cn("flex gap-3 rounded-2xl px-3 py-2.5", state === "now" && "bg-muted/70")}
    >
      <StepMarker state={state} />
      <div className="min-w-0 flex-1">
        <p
          className={cn(
            "text-sm font-medium",
            state === "done" && "text-muted-foreground line-through decoration-foreground/20",
          )}
        >
          {step.title}
          {state === "done" ? <span className="sr-only"> (concluído)</span> : null}
        </p>
        {state === "now" ? (
          <div className="mt-1 grid gap-3">
            <p className="text-footnote text-pretty text-muted-foreground">{step.description}</p>
            <SetupStepAction step={step} />
          </div>
        ) : editable ? (
          <div className="mt-2">
            <SetupStepAction step={step} done />
          </div>
        ) : null}
      </div>
    </li>
  );
}

function minutesLabel(minutes: number): string {
  return minutes === 1 ? "Falta cerca de 1 minuto." : `Faltam cerca de ${minutes} minutos.`;
}

/**
 * The overview checklist highlights the next step and lets resellers edit completed profile steps.
 */
export function SetupChecklist({ progress }: { progress: SetupProgress }) {
  const next = findNextStep(progress);
  if (next === undefined) {
    return null;
  }
  const steps = getSetupSteps();
  return (
    <section
      aria-labelledby="setup-title"
      className="surface-card grid content-start gap-4 rounded-3xl bg-card p-5 sm:p-6"
    >
      <div className="flex items-center gap-3.5">
        <ProgressRing done={countDoneSteps(progress)} total={steps.length} />
        <div>
          <h2 id="setup-title" className="text-subhead font-semibold tracking-tight">
            Prepare sua loja
          </h2>
          <p className="text-footnote text-muted-foreground">
            {minutesLabel(remainingSetupMinutes(progress))}
          </p>
        </div>
      </div>
      <ol className="-mx-3 grid gap-0.5">
        {steps.map((step) => (
          <ChecklistStep key={step.key} step={step} state={stepStateOf(progress, step, next)} />
        ))}
      </ol>
    </section>
  );
}
