import { formatCents } from "@sellbridge/shared/money";
import { Link } from "@tanstack/react-router";
import type { ReportPeriodSearch } from "@sellbridge/shared/schemas";
import { AdminStatus } from "@/components/admin-console";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { supplierFeeSituation } from "@/features/admin-platform-fee/fee-check-text";
import type { SupplierFeeCheck } from "@/features/admin-platform-fee/fee-check-view";
import { cn } from "@/lib/utils";

const MONEY_CELL = "text-right tabular-nums";

function SupplierRow({
  supplier,
  period,
}: {
  supplier: SupplierFeeCheck;
  period: ReportPeriodSearch;
}) {
  const { totals } = supplier;
  const situation = supplierFeeSituation(totals);
  return (
    <TableRow>
      <th scope="row" className="px-4 py-4 text-left font-medium first:pl-6">
        <Link
          to="/admin/conferencia-taxa"
          search={{ ...period, vista: "taxa", fornecedor: supplier.supplierId }}
          className="underline-offset-4 hover:underline focus-visible:underline"
        >
          {supplier.supplierName}
        </Link>
      </th>
      <TableCell className={MONEY_CELL}>{formatCents(totals.soldCents)}</TableCell>
      <TableCell className={MONEY_CELL}>{formatCents(totals.expectedFeeCents)}</TableCell>
      <TableCell className={MONEY_CELL}>{formatCents(totals.receivedFeeCents)}</TableCell>
      <TableCell className={MONEY_CELL}>{formatCents(totals.awaitingFeeCents)}</TableCell>
      <TableCell
        className={cn(MONEY_CELL, totals.missingFeeCents > 0 && "font-semibold text-destructive")}
      >
        {formatCents(totals.missingFeeCents)}
      </TableCell>
      <TableCell>
        <AdminStatus tone={situation.tone} label={situation.label} />
      </TableCell>
    </TableRow>
  );
}

function MobileSupplierRow({
  supplier,
  period,
}: {
  supplier: SupplierFeeCheck;
  period: ReportPeriodSearch;
}) {
  const { totals } = supplier;
  const situation = supplierFeeSituation(totals);
  return (
    <li className="space-y-1.5 px-4 py-3">
      <Link
        to="/admin/conferencia-taxa"
        search={{ ...period, vista: "taxa", fornecedor: supplier.supplierId }}
        className="font-medium underline underline-offset-4"
      >
        {supplier.supplierName}
      </Link>
      <p className="text-sm tabular-nums">
        Taxa {formatCents(totals.expectedFeeCents)} · Recebida{" "}
        {formatCents(totals.receivedFeeCents)}
      </p>
      <p
        className={cn(
          "text-sm tabular-nums",
          totals.missingFeeCents > 0 && "font-semibold text-destructive",
        )}
      >
        Faltando {formatCents(totals.missingFeeCents)}
      </p>
      <AdminStatus tone={situation.tone} label={situation.label} />
    </li>
  );
}

/** One line per supplier: the month's sales, the 4% expected and where it is. */
export function SupplierFeeTable({
  suppliers,
  period,
}: {
  suppliers: readonly SupplierFeeCheck[];
  period: ReportPeriodSearch;
}) {
  return (
    <>
      <ul aria-label="Fornecedores" className="divide-y divide-border md:hidden">
        {suppliers.map((supplier) => (
          <MobileSupplierRow key={supplier.supplierId} supplier={supplier} period={period} />
        ))}
      </ul>
      <Table className="max-md:hidden">
        <caption className="sr-only">A taxa de 4% de cada fornecedor no período</caption>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Fornecedor</TableHead>
            <TableHead scope="col" className="text-right">
              Vendido
            </TableHead>
            <TableHead scope="col" className="text-right">
              Taxa esperada
            </TableHead>
            <TableHead scope="col" className="text-right">
              Recebida
            </TableHead>
            <TableHead scope="col" className="text-right">
              A receber
            </TableHead>
            <TableHead scope="col" className="text-right">
              Faltando
            </TableHead>
            <TableHead scope="col">Situação</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {suppliers.map((supplier) => (
            <SupplierRow key={supplier.supplierId} supplier={supplier} period={period} />
          ))}
        </TableBody>
      </Table>
    </>
  );
}
