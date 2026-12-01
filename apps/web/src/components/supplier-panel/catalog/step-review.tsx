import { PlainIcon, RefreshCircleIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import type { CompletenessReport } from "@sellbridge/shared/supplier-panel-catalog-completeness";
import type { ProductReviewStatus } from "@sellbridge/shared/supplier-panel-catalog-status";
import { parseCsvMoney } from "@sellbridge/shared/product-csv";
import type { ReactNode } from "react";
import { Money } from "@/components/data/money";
import { FormErrorAlert } from "@/components/form/form-feedback";
import { Button } from "@/components/ui/button";
import type { PanelFormValues } from "@/features/supplier-panel/catalog/draft-form";
import { PACKAGE_WEIGHT_ATTRIBUTE } from "@sellbridge/shared/shipping-weight";
import { ReviewStatus } from "./review-status";
import { CONTROL_HINTS, TERM_HINTS } from "@/components/icons/action-icons";
import { DisabledHint, HintedText } from "@/components/ui/hint";
import { usePanelSupplierApproved } from "@/features/supplier-panel/use-panel-supplier";

/** While the brand itself is under review, publishing does not reach resellers yet. */
const DRAFT_NOTE_UNDER_REVIEW =
  "Publique quando estiver pronto: o produto aparece para os revendedores assim que sua marca for aprovada.";

const STATUS_NOTES: Readonly<Record<ProductReviewStatus, string>> = {
  draft: "Publique quando estiver pronto: o produto aparece para os revendedores na hora.",
  in_review: "Ao salvar uma edição, o produto já fica à venda.",
  approved: "À venda para os revendedores. As edições valem na hora.",
  rejected: "Corrija os campos marcados e publique de novo.",
};

export function SummaryRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-right text-sm font-medium">{children}</dd>
    </div>
  );
}

/** A value still missing: amber, with the way to the field that takes it. */
export function Missing({ field, onFix }: { field: string; onFix: (field: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onFix(field)}
      className="font-medium text-amber-700 underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-amber-400"
    >
      Não informado · Preencher
    </button>
  );
}

export interface SubmitProps {
  blockingCount: number;
  /** False while a change is still on its way to the server. */
  canSubmitNow: boolean;
  isSubmitting: boolean;
  submitError: string | null;
  onSubmit: () => void;
}

export function SubmitForReview({
  blockingCount,
  canSubmitNow,
  isSubmitting,
  submitError,
  onSubmit,
}: SubmitProps) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
      className="grid gap-3"
    >
      <FormErrorAlert message={submitError} />
      {blockingCount > 0 ? (
        <p className="text-sm font-medium text-amber-700 dark:text-amber-400">
          {blockingCount === 1 ? "Falta 1 item" : `Faltam ${blockingCount} itens`} para publicar:
          veja em “Pronto para publicar”, ao lado.
        </p>
      ) : null}
      <DisabledHint
        reason={blockingCount > 0 ? CONTROL_HINTS.submitBlocked : undefined}
        className="justify-self-start"
      >
        <Button
          type="submit"
          className="justify-self-start"
          disabled={isSubmitting || blockingCount > 0 || !canSubmitNow}
          aria-busy={isSubmitting}
        >
          {isSubmitting ? (
            <Icon icon={RefreshCircleIcon} className="animate-spin" aria-hidden="true" />
          ) : (
            <Icon icon={PlainIcon} aria-hidden="true" />
          )}
          {isSubmitting ? "Publicando…" : "Publicar"}
        </Button>
      </DisabledHint>
    </form>
  );
}

/** Where the product stands and what publishing does now, in the supplier's words. */
export function StatusNote({ status }: { status: ProductReviewStatus }) {
  const supplierApproved = usePanelSupplierApproved();
  return (
    <div className="space-y-2 rounded-2xl bg-muted/60 p-4">
      <ReviewStatus status={status} />
      <p className="text-sm text-muted-foreground">
        {status === "draft" && !supplierApproved ? DRAFT_NOTE_UNDER_REVIEW : STATUS_NOTES[status]}
      </p>
    </div>
  );
}

export function StepReview({
  values,
  categoryName,
  status,
  report,
  onFix,
  ...submit
}: Omit<SubmitProps, "blockingCount"> & {
  values: PanelFormValues;
  categoryName: string | null;
  status: ProductReviewStatus;
  report: CompletenessReport;
  /** Opens the step and field of a missing value. */
  onFix: (field: string) => void;
}) {
  const cost = parseCsvMoney(values.cost);
  const or = (value: ReactNode, field: string) =>
    value === "" || value === null ? <Missing field={field} onFix={onFix} /> : value;
  const weight = values.attributes[PACKAGE_WEIGHT_ATTRIBUTE] ?? "";
  return (
    <div className="grid gap-6">
      <dl className="motion-list divide-y divide-border">
        <SummaryRow label="Categoria">{or(categoryName, "categoryId")}</SummaryRow>
        <SummaryRow label="Título">{or(values.title, "title")}</SummaryRow>
        <SummaryRow
          label={
            <HintedText label={TERM_HINTS.productCode} className="hinted-term">
              Código
            </HintedText>
          }
        >
          {or(values.sku, "sku")}
        </SummaryRow>
        <SummaryRow label="Custo">
          {cost === null ? or("", "costCents") : <Money cents={cost} />}
        </SummaryRow>
        <SummaryRow label="Estoque">{or(values.stock, "stock")}</SummaryRow>
        <SummaryRow label="Imagens">
          {values.imageUrls.length === 0 ? or("", "imageUrls") : values.imageUrls.length}
        </SummaryRow>
        <SummaryRow label="Peso da embalagem">
          {weight === "" ? or("", `attributes.${PACKAGE_WEIGHT_ATTRIBUTE}`) : `${weight} g`}
        </SummaryRow>
        <SummaryRow label="NCM">{or(values.fiscal.ncm, "fiscal.ncm")}</SummaryRow>
      </dl>
      <StatusNote status={status} />
      {status === "draft" ? (
        <SubmitForReview {...submit} blockingCount={report.blocking.length} />
      ) : null}
    </div>
  );
}
