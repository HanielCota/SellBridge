import { ArrowLeftIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { ErrorState } from "@/components/feedback/error-state";
import { PageHeader } from "@/components/layout/page-header";
import { PanelNotice } from "../panel-notice";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  dropClosedProductForm,
  supplierPanelProductFormQueryOptions,
} from "@/features/supplier-panel/catalog/catalog.queries";
import { isFormSwitchFresh } from "@/features/supplier-panel/catalog/form-switch";
import {
  inputIdOf,
  FORM_STEPS,
  stepOfField,
  type FormStepId,
} from "@/features/supplier-panel/catalog/draft-form";
import { isStockFromBling } from "@/features/supplier-panel/catalog/stock-from-bling";
import { isReadyToPublish } from "@/features/supplier-panel/catalog/publish-readiness";
import { useProductForm } from "@/features/supplier-panel/catalog/use-product-form";
import { useDraftFormId } from "@/features/supplier-panel/catalog/use-draft-form-id";
import { errorMessage } from "@/lib/errors";
import { prefersReducedMotion } from "@/lib/rewind";
import { AutosaveIndicator } from "./autosave-indicator";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { costRiseWording } from "@/features/supplier-panel/catalog/cost-rise-wording";
import { CompletenessMeter } from "./completeness-meter";
import { groupReasons } from "./field-reason";
import { FormStepper } from "./form-stepper";
import { ReviewStatus } from "./review-status";
import { StepCategory } from "./step-category";
import { StepDetails } from "./step-details";
import { StepImages } from "./step-images";
import { StepReview } from "./step-review";
import { CategoryQuestion, GridTypeQuestion } from "./grid/grid-type-question";

type FormData = Awaited<
  ReturnType<NonNullable<ReturnType<typeof supplierPanelProductFormQueryOptions>["queryFn"]>>
>;

interface ProductStepFormProps {
  supplierId: string;
  /** Absent for a new product; the form then makes up its id for idempotent autosave. */
  productId?: string | undefined;
  /** A field to open on, as "Corrigir" asks (e.g. `imageUrls`, `attributes.BRAND`). */
  focusField?: string | undefined;
  onBack: () => void;
  onCreated?: ((productId: string) => void) | undefined;
  /** Opens the grid form instead; set while grids are on (PRODUCT_GRID_ENABLED). */
  onChooseGrid?: (() => void) | undefined;
}

/**
 * Opens the field's step, then moves focus to it once it is on screen. The target lives in a
 * ref and is consumed after the next commit, so no state is set from inside the effect.
 */
function useFieldFocus(initialField: string | undefined, setStep: (step: FormStepId) => void) {
  const pending = useRef(initialField);
  useEffect(() => {
    if (pending.current === undefined) {
      return;
    }
    const element = document.getElementById(inputIdOf(pending.current));
    if (element === null) {
      return;
    }
    pending.current = undefined;
    element.scrollIntoView({
      block: "center",
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
    element.focus({ preventScroll: true });
  });
  return (field: string) => {
    pending.current = field;
    setStep(stepOfField(field));
  };
}

/** Same look as `BackLink`, for a panel whose routes are wired by the access work. */
function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <Button variant="ghost" size="sm" className="-ml-3 w-fit print:hidden" onClick={onBack}>
      <Icon icon={ArrowLeftIcon} aria-hidden="true" />
      Produtos
    </Button>
  );
}

type ProductForm = ReturnType<typeof useProductForm>;

/** Give the stored draft its permanent address without discarding newer edits. */
function useDraftAddress(form: ProductForm, onCreated: ProductStepFormProps["onCreated"]) {
  const notified = useRef(false);
  useEffect(() => {
    if (notified.current || form.saved === null || onCreated === undefined) return;
    notified.current = true;
    onCreated(form.saved.id);
  }, [form.saved, onCreated]);
}

function StepNavigation({
  step,
  onChange,
}: {
  step: FormStepId;
  onChange: (step: FormStepId) => void;
}) {
  const index = FORM_STEPS.findIndex((item) => item.id === step);
  const previous = FORM_STEPS[index - 1];
  const next = FORM_STEPS[index + 1];
  return (
    <nav
      aria-label="Navegar entre etapas"
      className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:justify-between"
    >
      {previous === undefined ? null : (
        <Button variant="outline" onClick={() => onChange(previous.id)}>
          Voltar: {previous.label}
        </Button>
      )}
      {next === undefined ? null : (
        <Button onClick={() => onChange(next.id)}>Continuar: {next.label}</Button>
      )}
    </nav>
  );
}

/** Nothing typed is still on its way to the server, the debounce included. */
function isSettled(form: ProductForm): boolean {
  return isReadyToPublish({
    isStored: form.saved !== null,
    autosaveState: form.autosave.state.kind,
    hasUnsavedChanges: form.autosave.hasUnsavedChanges(form.values),
  });
}

/** The kind of product is chosen before anything is saved; afterwards it stays as it is. */
function CategoryStep({
  stepProps,
  categories,
  isNew,
  onChooseGrid,
}: {
  stepProps: Omit<Parameters<typeof StepCategory>[0], "categories">;
  categories: FormData["categories"];
  isNew: boolean;
  onChooseGrid: (() => void) | undefined;
}) {
  if (onChooseGrid === undefined || !isNew) {
    return <StepCategory {...stepProps} categories={categories} />;
  }
  return (
    <div className="grid gap-8">
      <GridTypeQuestion
        hasGrid={false}
        onChange={(hasGrid) => {
          if (hasGrid) onChooseGrid();
        }}
      />
      <div className="grid gap-3">
        <CategoryQuestion />
        <StepCategory {...stepProps} categories={categories} />
      </div>
    </div>
  );
}

/** The open step; a newly chosen one slides in fresh (the caller keys it by step). */
function StepContent(props: Parameters<typeof StepBody>[0]) {
  const [quiet] = useState(() => isFormSwitchFresh());
  return (
    <div className={quiet ? undefined : "motion-rise"}>
      <StepBody {...props} />
    </div>
  );
}

function ReviewStep({ form, onFix }: { form: ProductForm; onFix: (field: string) => void }) {
  return (
    <StepReview
      onFix={onFix}
      values={form.values}
      categoryName={form.category?.name ?? null}
      status={form.status}
      report={form.report}
      canSubmitNow={isSettled(form)}
      isSubmitting={form.submit.isPending}
      submitError={form.submit.isError ? errorMessage(form.submit.error) : null}
      onSubmit={() => form.submit.mutate()}
    />
  );
}

function StepBody({
  step,
  form,
  categories,
  taxDefaults,
  supplierId,
  onChooseGrid,
  product,
  onFix,
}: {
  step: FormStepId;
  onFix: (field: string) => void;
  form: ProductForm;
  categories: FormData["categories"];
  taxDefaults: FormData["taxDefaults"];
  supplierId: string;
  onChooseGrid: (() => void) | undefined;
  product: FormData["product"];
}) {
  const [stockFromBling] = useState(() => isStockFromBling(product, new Date()));
  const stepProps = {
    values: form.values,
    errors: form.autosave.state.kind === "invalid" ? form.autosave.state.errors : {},
    reasons: groupReasons(form.reasons, form.edited),
    onChange: form.change,
  };
  switch (step) {
    case "category": {
      return (
        <CategoryStep
          stepProps={stepProps}
          categories={categories}
          isNew={form.saved === null}
          onChooseGrid={onChooseGrid}
        />
      );
    }
    case "details":
    case "shipping": {
      return (
        <StepDetails
          {...stepProps}
          part={step === "details" ? "product" : "shipping"}
          required={form.required}
          taxDefaults={taxDefaults}
          mercadoLivre={{ supplierId, ficha: form.ficha }}
          stockFromBling={stockFromBling}
        />
      );
    }
    case "images": {
      return <StepImages {...stepProps} supplierId={supplierId} />;
    }
    default: {
      return <ReviewStep form={form} onFix={onFix} />;
    }
  }
}

const NEW_PRODUCT_HINT =
  "Escreva o código do produto e o cadastro passa a salvar sozinho. Você pode sair e continuar depois.";
const SAVED_PRODUCT_HINT = "Tudo o que você muda é salvo sozinho.";

function ProductFormHeader({ form, onBack }: { form: ProductForm; onBack: () => void }) {
  return (
    <PageHeader
      back={
        <BackButton
          onBack={() => {
            if (form.canDiscard()) {
              onBack();
            }
          }}
        />
      }
      title={form.values.title.trim() === "" ? "Novo produto" : form.values.title}
      description={form.saved === null ? NEW_PRODUCT_HINT : SAVED_PRODUCT_HINT}
      actions={form.saved === null ? undefined : <ReviewStatus status={form.status} />}
    />
  );
}

function LoadedForm({
  supplierId,
  productId,
  data,
  focusField,
  onBack,
  onCreated,
  onChooseGrid,
}: Omit<ProductStepFormProps, "productId"> & { data: FormData; productId: string }) {
  const form = useProductForm({
    supplierId,
    productId,
    product: data.product,
    categories: data.categories,
    taxDefaults: data.taxDefaults,
    brandNiche: data.brandNiche,
    productGridEnabled: data.productGridEnabled,
  });
  const [step, setStep] = useState<FormStepId>(() =>
    focusField === undefined ? "category" : stepOfField(focusField),
  );
  const focusOn = useFieldFocus(focusField, setStep);
  useDraftAddress(form, onCreated);
  return (
    <div className="space-y-8">
      <ProductFormHeader form={form} onBack={onBack} />
      <PanelNotice />
      {/* The same width as the colour and size form, so switching between them never jumps. */}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="surface-card min-w-0 space-y-6 rounded-3xl bg-card p-5 sm:p-6">
          <FormStepper
            current={step}
            blocking={form.report.blocking}
            onSelect={setStep}
            steps={FORM_STEPS}
            stepOf={stepOfField}
          />
          <StepContent
            key={step}
            onFix={focusOn}
            step={step}
            form={form}
            categories={data.categories}
            taxDefaults={data.taxDefaults}
            supplierId={supplierId}
            onChooseGrid={data.productGridEnabled ? onChooseGrid : undefined}
            product={data.product}
          />
          <FormAutosave form={form} />
          <StepNavigation step={step} onChange={setStep} />
        </section>
        <ChecklistAside report={form.report} onFix={focusOn} />
      </div>
    </div>
  );
}

/** The save status, and the question a raised cost asks before it is saved. */
function FormAutosave({ form }: { form: ProductForm }) {
  return (
    <>
      <AutosaveIndicator
        state={form.autosave.state}
        onRetry={form.autosave.retry}
        onReload={() => window.location.reload()}
      />
      <CostRiseConfirmation form={form} />
    </>
  );
}

/**
 * A raised cost that puts resellers' live listings at a loss is saved only after the supplier
 * reads how many and confirms; closing the window puts the old cost back.
 */
function CostRiseConfirmation({ form }: { form: ProductForm }) {
  const state = form.autosave.state;
  if (state.kind !== "confirm-cost") {
    return null;
  }
  const { costRise } = state;
  const wording = costRiseWording(costRise);
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (open) {
          return;
        }
        form.keepCost(costRise.previousCostCents);
      }}
      title={wording.title}
      description={wording.description}
      confirmLabel={wording.confirmLabel}
      pendingLabel="Salvando…"
      isPending={false}
      cancelLabel={wording.cancelLabel}
      className="sm:max-w-md"
      onConfirm={() => form.autosave.confirmCost(costRise.costCents)}
    />
  );
}

/** What is left to publish, beside the form; it settles in just after the step. */
export function ChecklistAside(props: Parameters<typeof CompletenessMeter>[0]) {
  const [quiet] = useState(() => isFormSwitchFresh());
  return (
    <aside
      className={cn(
        "surface-card rounded-3xl bg-card p-5 [--enter-delay:120ms] lg:sticky lg:top-24",
        !quiet && "motion-rise",
      )}
    >
      <CompletenessMeter {...props} />
    </aside>
  );
}

export function ProductStepForm({
  supplierId,
  productId,
  focusField,
  onBack,
  onCreated,
  onChooseGrid,
}: ProductStepFormProps) {
  const editingId = useDraftFormId(productId);
  const queryClient = useQueryClient();
  const query = useQuery(supplierPanelProductFormQueryOptions(supplierId, productId));
  useEffect(() => {
    if (productId === undefined) {
      return undefined;
    }
    // After the commit, so the query's own observer has already let go of it.
    return () => queueMicrotask(() => dropClosedProductForm(queryClient, supplierId, productId));
  }, [queryClient, supplierId, productId]);
  if (query.isPending) {
    return <Skeleton className="h-[32rem] rounded-3xl" aria-label="Carregando produto" />;
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  return (
    <LoadedForm
      key={`${supplierId}/${editingId}`}
      supplierId={supplierId}
      productId={editingId}
      data={query.data}
      focusField={focusField}
      onBack={onBack}
      onCreated={onCreated}
      onChooseGrid={onChooseGrid}
    />
  );
}
