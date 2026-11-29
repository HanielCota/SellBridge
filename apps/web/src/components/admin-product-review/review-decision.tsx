import { CheckIcon, CloseIcon, DangerTriangleIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import type { ProductAwaitingReview } from "@sellbridge/database/repositories";
import { reviewFieldLabel, reviewFieldOptions } from "@sellbridge/shared/supplier-product-review";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { SmartDate } from "@/components/data/smart-date";
import { AdminPanel, AdminStatus } from "@/components/admin-console";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { CompletenessMeter } from "@/components/supplier-panel/catalog/completeness-meter";
import { PRODUCT_REVIEW_STATUS_LABELS } from "@sellbridge/shared/supplier-panel-catalog-status";
import { Button } from "@/components/ui/button";
import { useCatalogAction } from "@/features/admin-suppliers/use-catalog-action";
import {
  addIssueReason,
  addPresetReason,
  checkRejection,
  removeReason,
  updateReason,
  type DraftReason,
} from "@/features/admin-product-review/rejection-draft";
import { reviewQueueKey } from "@/features/admin-product-review/review.queries";
import {
  adminApprovePanelProduct,
  adminRejectPanelProduct,
} from "@/features/supplier-panel/catalog/catalog.functions";
import { RejectionReasonsEditor } from "./rejection-reasons-editor";
import { REVIEW_STATUS_TONES } from "./review-tones";
import { CONTROL_HINTS } from "@/components/icons/action-icons";
import { Hint } from "@/components/ui/hint";

const NO_ERRORS: ReadonlyMap<string, string> = new Map();

function useReviewActions(onDecided: () => void) {
  const queryClient = useQueryClient();
  async function afterDecision() {
    await queryClient.invalidateQueries({ queryKey: reviewQueueKey });
    onDecided();
  }
  const approve = useCatalogAction(
    adminApprovePanelProduct,
    "Produto aprovado",
    () => void afterDecision(),
  );
  const reject = useCatalogAction(
    adminRejectPanelProduct,
    "Produto reprovado",
    () => void afterDecision(),
  );
  return { approve, reject };
}

/** A product someone already decided: say so instead of offering the buttons again. */
function AlreadyDecided({ product }: { product: ProductAwaitingReview }) {
  return (
    <AdminPanel
      title="Decisão"
      actions={
        <AdminStatus
          tone={REVIEW_STATUS_TONES[product.reviewStatus]}
          label={PRODUCT_REVIEW_STATUS_LABELS[product.reviewStatus]}
        />
      }
    >
      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          {product.reviewedAt === null ? (
            "Não está mais em análise."
          ) : (
            <>
              Decidido <SmartDate date={product.reviewedAt} />.
            </>
          )}
        </p>
        {product.rejectionReasons.length > 0 ? (
          <ul className="space-y-1">
            {product.rejectionReasons.map((reason) => (
              <li key={`${reason.field}-${reason.rule}`}>
                <span className="font-medium">{reviewFieldLabel(reason.field)}:</span>{" "}
                {reason.message}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </AdminPanel>
  );
}

/**
 * A product the marketplace would refuse can still be approved (the reviewer may know better),
 * but never without saying so: approving it silently was the panel's most common surprise.
 */
function ApproveRow({
  busy,
  blocking,
  onApprove,
}: {
  busy: boolean;
  blocking: number;
  onApprove: () => void;
}) {
  return (
    <div className="space-y-3">
      {blocking > 0 ? (
        <Alert role="note">
          <Icon icon={DangerTriangleIcon} aria-hidden="true" />
          <AlertDescription>
            Com {blocking} {blocking === 1 ? "pendência" : "pendências"}, a publicação no Mercado
            Livre vai falhar.
          </AlertDescription>
        </Alert>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Hint label={CONTROL_HINTS.approveProduct} openOnTap={false}>
          <Button disabled={busy} onClick={onApprove}>
            <Icon icon={CheckIcon} aria-hidden="true" />
            {blocking > 0 ? "Aprovar mesmo assim" : "Aprovar"}
          </Button>
        </Hint>
        <p className="text-footnote text-muted-foreground">Fica visível para os revendedores.</p>
      </div>
    </div>
  );
}

/** The meter brings its own heading; the card only adds how to use it here. */
function CompletenessCard({
  product,
  onPick,
}: {
  product: ProductAwaitingReview;
  onPick: (field: string) => void;
}) {
  return (
    <AdminPanel label="Completude">
      <div className="space-y-3">
        <CompletenessMeter report={product.completeness} onFix={onPick} />
        <p className="text-footnote text-muted-foreground">
          Toque num item para transformá-lo em motivo de reprovação.
        </p>
      </div>
    </AdminPanel>
  );
}

interface RejectSectionProps {
  product: ProductAwaitingReview;
  reasons: DraftReason[];
  /** The check of the reasons, once the reviewer tried to send them; null before that. */
  check: ReturnType<typeof checkRejection> | null;
  busy: boolean;
  onReasons: (update: (current: DraftReason[]) => DraftReason[]) => void;
  onSubmit: () => void;
}

function RejectSection({ product, reasons, check, busy, onReasons, onSubmit }: RejectSectionProps) {
  const invalid = check !== null && !check.valid;
  return (
    <section aria-labelledby="reject-title" className="space-y-3 border-t border-border pt-5">
      <div className="space-y-0.5">
        <h3 id="reject-title" className="text-sm font-semibold">
          Reprovar
        </h3>
        <p className="text-footnote text-muted-foreground">
          O fornecedor vê cada motivo no campo indicado.
        </p>
      </div>
      <RejectionReasonsEditor
        reasons={reasons}
        fieldOptions={reviewFieldOptions(
          Object.keys(product.mercadoLivreAttributes),
          reasons.map((reason) => reason.field),
        )}
        errorsByKey={invalid ? check.byKey : NO_ERRORS}
        formError={invalid ? check.formError : null}
        onAdd={(rule) =>
          onReasons((current) => addPresetReason(current, rule, crypto.randomUUID()))
        }
        onChange={(key, patch) => onReasons((current) => updateReason(current, key, patch))}
        onRemove={(key) => onReasons((current) => removeReason(current, key))}
      />
      <Hint label={CONTROL_HINTS.rejectProduct} openOnTap={false}>
        <Button variant="outline" disabled={busy} onClick={onSubmit}>
          <Icon icon={CloseIcon} aria-hidden="true" />
          Reprovar com {reasons.length} {reasons.length === 1 ? "motivo" : "motivos"}
        </Button>
      </Hint>
    </section>
  );
}

interface ReviewDecisionProps {
  product: ProductAwaitingReview;
  onDecided: () => void;
}

/**
 * Approve in one click, or reject with at least one reason tied to a field. Clicking a
 * completeness problem turns it into a reason, so the obvious ones need no typing.
 */
export function ReviewDecision({ product, onDecided }: ReviewDecisionProps) {
  const [reasons, setReasons] = useState<DraftReason[]>([]);
  const [showErrors, setShowErrors] = useState(false);
  const { approve, reject } = useReviewActions(onDecided);
  if (product.reviewStatus !== "in_review") {
    return <AlreadyDecided product={product} />;
  }
  const check = checkRejection(reasons);
  const busy = approve.isPending || reject.isPending;
  const ref = { supplierId: product.supplierId, productId: product.id };
  const allIssues = [...product.completeness.blocking, ...product.completeness.improvements];

  function addFromIssue(field: string) {
    const issue = allIssues.find((candidate) => candidate.field === field);
    if (issue === undefined) {
      return;
    }
    setReasons((current) => addIssueReason(current, issue, crypto.randomUUID()));
  }

  function submitRejection() {
    if (!check.valid) {
      setShowErrors(true);
      return;
    }
    reject.mutate({ data: { ...ref, reasons: check.reasons } });
  }

  return (
    <>
      <AdminPanel title="Decisão" description="Aprove, ou reprove com um motivo para cada campo.">
        <div className="space-y-6">
          <ApproveRow
            busy={busy}
            blocking={product.completeness.blocking.length}
            onApprove={() => approve.mutate({ data: ref })}
          />
          <RejectSection
            product={product}
            reasons={reasons}
            check={showErrors ? check : null}
            busy={busy}
            onReasons={setReasons}
            onSubmit={submitRejection}
          />
        </div>
      </AdminPanel>
      <CompletenessCard product={product} onPick={addFromIssue} />
    </>
  );
}
