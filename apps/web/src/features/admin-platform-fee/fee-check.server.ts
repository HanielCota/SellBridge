import {
  listFeeCheckGroups,
  listFeeCheckParcels,
  type SupplierFeeCheckGroup,
} from "@sellbridge/database/repositories";
import { feeCheckTotalsOf } from "@sellbridge/shared/platform-fee-check";
import { resolveReportPeriod } from "@sellbridge/shared/report-period";
import type { ReportPeriodSearch } from "@sellbridge/shared/schemas";
import { validationError } from "@sellbridge/shared/errors";
import { database } from "@/lib/server/database";
import {
  decodeStatementCursor,
  encodeStatementCursor,
} from "@/features/supplier-panel/statement/statement-cursor";
import type { FeeCheckParcelPage, FeeCheckSummary, SupplierFeeCheck } from "./fee-check-view";

export const FEE_CHECK_PAGE_SIZE = 50;

function groupsBySupplier(groups: readonly SupplierFeeCheckGroup[]) {
  const bySupplier = new Map<string, SupplierFeeCheckGroup[]>();
  for (const group of groups) {
    const list = bySupplier.get(group.supplierId);
    if (list === undefined) {
      bySupplier.set(group.supplierId, [group]);
      continue;
    }
    list.push(group);
  }
  return bySupplier;
}

function supplierOrder(left: SupplierFeeCheck, right: SupplierFeeCheck): number {
  const byProblems = right.totals.problemCount - left.totals.problemCount;
  if (byProblems !== 0) {
    return byProblems;
  }
  return left.supplierName.localeCompare(right.supplierName, "pt-BR");
}

/** The period's totals, for all suppliers and for each one. */
export async function loadFeeCheckSummary(input: {
  search: ReportPeriodSearch;
  now: Date;
}): Promise<FeeCheckSummary> {
  const period = resolveReportPeriod(input.search, input.now);
  const groups = await listFeeCheckGroups(database, { from: period.from, to: period.to });
  const suppliers: SupplierFeeCheck[] = [];
  for (const [supplierId, supplierGroups] of groupsBySupplier(groups)) {
    suppliers.push({
      supplierId,
      supplierName: supplierGroups[0]?.supplierName ?? "",
      totals: feeCheckTotalsOf(supplierGroups),
    });
  }
  return { totals: feeCheckTotalsOf(groups), suppliers: suppliers.toSorted(supplierOrder) };
}

function cursorOf(cursor: string | undefined) {
  if (cursor === undefined) {
    return null;
  }
  const decoded = decodeStatementCursor(cursor);
  if (decoded === null) {
    throw validationError("Não foi possível carregar mais parcelas. Recarregue a página.");
  }
  return decoded;
}

/** One page of a supplier's paid parcels in the period, newest payment first. */
export async function loadFeeCheckParcels(input: {
  search: ReportPeriodSearch;
  supplierId: string;
  onlyProblems: boolean;
  cursor: string | undefined;
  now: Date;
}): Promise<FeeCheckParcelPage> {
  const period = resolveReportPeriod(input.search, input.now);
  const rows = await listFeeCheckParcels(database, {
    from: period.from,
    to: period.to,
    supplierId: input.supplierId,
    onlyProblems: input.onlyProblems,
    cursor: cursorOf(input.cursor),
    limit: FEE_CHECK_PAGE_SIZE + 1,
  });
  const lines = rows.slice(0, FEE_CHECK_PAGE_SIZE);
  const last = lines.at(-1);
  const hasMore = rows.length > FEE_CHECK_PAGE_SIZE;
  return {
    lines,
    nextCursor: hasMore && last !== undefined ? encodeStatementCursor(last) : null,
  };
}
