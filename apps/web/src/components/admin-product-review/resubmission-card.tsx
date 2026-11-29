import type { ProductAwaitingReview } from "@sellbridge/database/repositories";
import { AdminPanel, AdminRows, AdminStatus } from "@/components/admin-console";
import { SmartDate } from "@/components/data/smart-date";
import {
  resubmissionChecks,
  type ResubmissionCheck,
} from "@/features/admin-product-review/resubmission";

function CheckRow({ check }: { check: ResubmissionCheck }) {
  return (
    <li className="space-y-1.5 px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">{check.title}</p>
        {check.stillFlagged ? <AdminStatus tone="warning" label="Ainda pendente" /> : null}
      </div>
      <p className="text-sm text-muted-foreground">{check.message}</p>
      <p className="text-sm">
        <span className="text-muted-foreground">{check.fieldLabel} agora: </span>
        {check.currentValue === null ? (
          <span className="text-muted-foreground italic">vazio</span>
        ) : (
          <span className="font-medium break-words">{check.currentValue}</span>
        )}
      </p>
    </li>
  );
}

function rejectedLine(reviewedAt: Date | null) {
  if (reviewedAt === null) {
    return "Confira se cada motivo da última reprovação foi corrigido.";
  }
  return (
    <>
      Reprovado <SmartDate date={reviewedAt} />. Confira se cada motivo foi corrigido.
    </>
  );
}

/**
 * A product the supplier sent again after a rejection: the reviewer starts from what was
 * asked last time and sees each field as it is now, instead of reviewing from scratch.
 */
export function ResubmissionCard({ product }: { product: ProductAwaitingReview }) {
  const checks = resubmissionChecks(product);
  if (checks.length === 0) {
    return null;
  }
  return (
    <AdminPanel
      title="Reenvio"
      description={rejectedLine(product.reviewedAt)}
      count={checks.length}
      flush
    >
      <AdminRows label="Motivos da última reprovação">
        {checks.map((check) => (
          <CheckRow key={check.key} check={check} />
        ))}
      </AdminRows>
    </AdminPanel>
  );
}
