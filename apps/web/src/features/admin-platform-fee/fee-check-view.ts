import type { FeeCheckParcel } from "@sellbridge/database/repositories";
import type { FeeCheckTotals } from "@sellbridge/shared/platform-fee-check";

export interface SupplierFeeCheck {
  supplierId: string;
  supplierName: string;
  totals: FeeCheckTotals;
}

export interface FeeCheckSummary {
  totals: FeeCheckTotals;
  /** The suppliers with a problem first, then by name. */
  suppliers: SupplierFeeCheck[];
}

export interface FeeCheckParcelPage {
  lines: FeeCheckParcel[];
  nextCursor: string | null;
}
