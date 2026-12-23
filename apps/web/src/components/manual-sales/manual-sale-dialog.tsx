import { formatCents } from "@sellbridge/shared/money";
import type { ManualSale } from "@sellbridge/shared/schemas";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  draftTotalCents,
  type DraftErrors,
  EMPTY_MANUAL_SALE,
  type ManualSaleDraft,
  readManualSale,
  withoutErrors,
} from "@/features/manual-sales/manual-sale-draft";
import { recordManualSaleFn } from "@/features/manual-sales/manual-sale.functions";
import {
  errorsUpToStep,
  firstStepWithError,
  MANUAL_SALE_STEP_TITLES,
  MANUAL_SALE_STEPS,
  type ManualSaleStep,
  nextStep,
  previousStep,
} from "@/features/manual-sales/manual-sale-steps";
import { useCountingNumber } from "@/hooks/use-counting-number";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { PRODUCT_SEARCH_ID } from "./manual-sale-products";
import { FEE_ERROR_KEY, ProductsStep, ReviewStep, SaleStep } from "./manual-sale-step-views";

const SALE_NUMBER_KEY = "externalOrderId";

/** The field to focus for an error key: "items" is the product search. */
function fieldIdOf(errorKey: string): string {
  if (errorKey === "items") {
    return PRODUCT_SEARCH_ID;
  }
  return `manual-sale-${errorKey.replaceAll(".", "-")}`;
}

// The step's fields render on the next frame, after the step changes.
function focusFirstError(errors: DraftErrors): void {
  const [first] = Object.keys(errors);
  if (first === undefined) {
    return;
  }
  requestAnimationFrame(() => document.getElementById(fieldIdOf(first))?.focus());
}

/** The order the reseller already has for the number typed, and what to say about it. */
interface KnownSale {
  readonly orderId: string;
  readonly message: string;
}

function useRecordManualSale(onRecorded: () => void, onAlreadyRecorded: (sale: KnownSale) => void) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: (sale: ManualSale) => recordManualSaleFn({ data: sale }),
    onSuccess: async (result) => {
      if (result.status === "already_recorded") {
        onAlreadyRecorded(result);
        return;
      }
      const { orderId } = result;
      toast.success("Venda registrada", {
        description: "Agora suba a etiqueta e envie o pedido ao fornecedor.",
      });
      onRecorded();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["operations"] }),
        queryClient.invalidateQueries({ queryKey: ["billing"] }),
        queryClient.invalidateQueries({ queryKey: ["manual-sale-sold-before"] }),
      ]);
      await navigate({ to: "/pedidos/$orderId", params: { orderId } });
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
}

/** "Etapa 2 de 3 · Produtos" and three bars, the done ones filled. */
function StepProgress({ step }: { step: ManualSaleStep }) {
  const index = MANUAL_SALE_STEPS.indexOf(step);
  return (
    <div className="space-y-2">
      <p className="text-footnote font-medium text-muted-foreground" aria-live="polite">
        Etapa {index + 1} de {MANUAL_SALE_STEPS.length} · {MANUAL_SALE_STEP_TITLES[step]}
      </p>
      <div className="grid grid-cols-3 gap-1.5" aria-hidden="true">
        {MANUAL_SALE_STEPS.map((item, itemIndex) => (
          <span key={item} className="h-1.5 overflow-hidden rounded-full bg-muted">
            <span
              className={cn(
                "motion-step-fill block h-full origin-left rounded-full bg-selected",
                itemIndex <= index ? "scale-x-100" : "scale-x-0",
              )}
            />
          </span>
        ))}
      </div>
    </div>
  );
}

function SaleTotal({ total }: { total: number | null }) {
  const shown = useCountingNumber(total ?? 0);
  return (
    <p className="motion-rise text-sm text-muted-foreground" aria-live="polite">
      Total:{" "}
      <span className="font-semibold text-foreground tabular-nums">
        {total === null ? "confira os preços" : formatCents(Math.round(shown))}
      </span>
    </p>
  );
}

function StepFooter({
  step,
  total,
  pending,
  onBack,
}: {
  step: ManualSaleStep;
  total: number | null;
  pending: boolean;
  onBack: () => void;
}) {
  const submitLabel = step === "review" ? "Registrar venda" : "Continuar";
  return (
    <div className="flex flex-wrap items-center gap-3 border-t px-6 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      {step === "sale" ? null : <SaleTotal total={total} />}
      <div className="ms-auto flex gap-2">
        {step === "sale" ? null : (
          <Button type="button" variant="ghost" onClick={onBack}>
            Voltar
          </Button>
        )}
        <Button type="submit" disabled={pending}>
          {pending ? "Registrando…" : submitLabel}
        </Button>
      </div>
    </div>
  );
}

type StepDirection = "forward" | "back";

/** A number is taken on one channel only, so another channel clears what was said about it. */
function changedSaleFields(patch: Partial<ManualSaleDraft>): string[] {
  const fields = Object.keys(patch);
  return patch.channel === undefined ? fields : [...fields, SALE_NUMBER_KEY];
}

/** The current step, entering again from the side it lies on each time the step changes. */
function StepBody({
  step,
  direction,
  draft,
  errors,
  knownOrderId,
  changeDraft,
}: {
  step: ManualSaleStep;
  direction: StepDirection;
  draft: ManualSaleDraft;
  errors: DraftErrors;
  knownOrderId: string | null;
  changeDraft: (next: ManualSaleDraft, changedFields: readonly string[]) => void;
}) {
  return (
    <div
      key={step}
      data-direction={direction}
      className="motion-step min-h-0 flex-1 overflow-y-auto px-6 pb-6"
    >
      {step === "sale" ? (
        <SaleStep
          draft={draft}
          errors={errors}
          knownOrderId={knownOrderId}
          onChange={(patch) =>
            changeDraft({ ...draft, ...patch }, [...changedSaleFields(patch), FEE_ERROR_KEY])
          }
        />
      ) : null}
      {step === "products" ? (
        <ProductsStep
          draft={draft}
          errors={errors}
          onDraftChange={(next) => changeDraft(next, ["items", FEE_ERROR_KEY])}
        />
      ) : null}
      {step === "review" ? (
        <ReviewStep
          draft={draft}
          errors={errors}
          onFeeChange={(fee) => changeDraft({ ...draft, fee }, [FEE_ERROR_KEY])}
        />
      ) : null}
    </div>
  );
}

function useManualSaleSteps(onRecorded: () => void) {
  const [draft, setDraft] = useState<ManualSaleDraft>(EMPTY_MANUAL_SALE);
  const [errors, setErrors] = useState<DraftErrors>({});
  const [step, setStep] = useState<ManualSaleStep>("sale");
  const [direction, setDirection] = useState<StepDirection>("forward");
  const [knownOrderId, setKnownOrderId] = useState<string | null>(null);
  const startOver = () => {
    onRecorded();
    setDraft(EMPTY_MANUAL_SALE);
    setStep("sale");
  };
  const showKnownSale = ({ orderId, message }: KnownSale) => {
    setKnownOrderId(orderId);
    setErrors({ [SALE_NUMBER_KEY]: message });
    setDirection("back");
    setStep("sale");
  };
  // The answer comes after the server's, so the field is focused once its step is on screen.
  useEffect(() => {
    if (knownOrderId !== null) {
      document.getElementById(fieldIdOf(SALE_NUMBER_KEY))?.focus();
    }
  }, [knownOrderId]);
  const mutation = useRecordManualSale(startOver, showKnownSale);
  // A message goes away as soon as its field changes; the rest wait for the next try.
  const changeDraft = (next: ManualSaleDraft, changedFields: readonly string[]) => {
    setDraft(next);
    setErrors((current) => withoutErrors(current, changedFields));
    if (changedFields.includes(SALE_NUMBER_KEY)) {
      setKnownOrderId(null);
    }
  };
  const goOn = () => {
    const result = readManualSale(draft);
    const blocking = result.errors === null ? {} : errorsUpToStep(result.errors, step);
    const errorStep = firstStepWithError(blocking);
    if (errorStep !== null) {
      setErrors(blocking);
      setDirection(errorStep === step ? direction : "back");
      setStep(errorStep);
      focusFirstError(blocking);
      return;
    }
    setErrors({});
    setKnownOrderId(null);
    if (step !== "review" || result.sale === null) {
      setDirection("forward");
      setStep(nextStep(step));
      return;
    }
    mutation.mutate(result.sale);
  };
  const back = () => {
    setDirection("back");
    setStep(previousStep(step));
  };
  const pending = mutation.isPending;
  return { draft, errors, step, direction, knownOrderId, changeDraft, goOn, back, pending };
}

/**
 * Registers a Shopee or TikTok Shop sale by hand in three steps, over the orders list. What was
 * typed stays while the page is open, so closing by mistake loses nothing.
 */
export function ManualSaleDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const sale = useManualSaleSteps(() => onOpenChange(false));
  const { draft, errors, step, changeDraft } = sale;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex flex-col gap-0 overflow-hidden p-0 h-[min(42rem,calc(100dvh-2rem))] sm:max-w-xl max-sm:top-auto max-sm:bottom-0 max-sm:h-[92dvh] max-sm:max-h-[92dvh] max-sm:max-w-full max-sm:translate-y-0 max-sm:rounded-b-none max-sm:data-[state=open]:slide-in-from-bottom-8 max-sm:data-[state=open]:zoom-in-100">
        <form
          noValidate
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            sale.goOn();
          }}
        >
          <DialogHeader className="gap-3 px-6 pt-6 pb-4">
            <DialogTitle className="text-xl">Registrar venda manual</DialogTitle>
            <DialogDescription>
              Para pedidos da Shopee e do TikTok Shop. Depois, suba a etiqueta e mande o pedido ao
              fornecedor.
            </DialogDescription>
            <StepProgress step={step} />
          </DialogHeader>
          <StepBody
            step={step}
            direction={sale.direction}
            draft={draft}
            errors={errors}
            knownOrderId={sale.knownOrderId}
            changeDraft={changeDraft}
          />
          <StepFooter
            step={step}
            total={draftTotalCents(draft)}
            pending={sale.pending}
            onBack={sale.back}
          />
        </form>
      </DialogContent>
    </Dialog>
  );
}
