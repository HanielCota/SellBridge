import type { FeeCheckParcel } from "@sellbridge/database/repositories";
import { formatCents } from "@sellbridge/shared/money";
import { AdminStatus } from "@/components/admin-console";
import { paymentMethodWord } from "@/components/supplier-payments/supplier-payment-badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { arrivedFeeCents, parcelFeeSituation } from "@/features/admin-platform-fee/fee-check-text";
import { formatShortDate } from "@/lib/relative-time";

const MONEY_CELL = "text-right tabular-nums";

function capitalized(word: string | null): string {
  if (word === null || word === "") {
    return "—";
  }
  return `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
}

function ParcelRow({ parcel }: { parcel: FeeCheckParcel }) {
  const situation = parcelFeeSituation(parcel);
  const arrived = arrivedFeeCents(parcel);
  return (
    <TableRow className="[&>*]:align-top">
      <th
        scope="row"
        className="px-4 py-4 text-left font-medium whitespace-nowrap tabular-nums first:pl-6"
      >
        Pedido {parcel.externalOrderId}
      </th>
      <TableCell className="tabular-nums">{formatShortDate(parcel.paidAt)}</TableCell>
      <TableCell>{capitalized(paymentMethodWord(parcel.paymentMethod))}</TableCell>
      <TableCell className={MONEY_CELL}>{formatCents(parcel.amountCents)}</TableCell>
      <TableCell className={MONEY_CELL}>{formatCents(parcel.platformFeeCents)}</TableCell>
      <TableCell className={MONEY_CELL}>{arrived === null ? "—" : formatCents(arrived)}</TableCell>
      <TableCell className="max-w-80 whitespace-normal">
        <AdminStatus tone={situation.tone} label={situation.label} />
        {situation.detail === null ? null : (
          <p className="mt-1.5 text-xs text-muted-foreground">{situation.detail}</p>
        )}
      </TableCell>
    </TableRow>
  );
}

function MobileParcelRow({ parcel }: { parcel: FeeCheckParcel }) {
  const situation = parcelFeeSituation(parcel);
  const arrived = arrivedFeeCents(parcel);
  return (
    <li className="space-y-1.5 px-4 py-3">
      <p className="font-medium tabular-nums">Pedido {parcel.externalOrderId}</p>
      <p className="text-xs text-muted-foreground tabular-nums">
        Pago em {formatShortDate(parcel.paidAt)} ·{" "}
        {capitalized(paymentMethodWord(parcel.paymentMethod))} · {formatCents(parcel.amountCents)}
      </p>
      <p className="text-sm tabular-nums">
        Taxa {formatCents(parcel.platformFeeCents)} · Chegou{" "}
        {arrived === null ? "—" : formatCents(arrived)}
      </p>
      <AdminStatus tone={situation.tone} label={situation.label} />
      {situation.detail === null ? null : (
        <p className="text-xs text-muted-foreground">{situation.detail}</p>
      )}
    </li>
  );
}

/** One line per paid parcel: what the reseller paid, the 4% expected and what arrived. */
export function ParcelFeeTable({
  parcels,
  supplierName,
}: {
  parcels: readonly FeeCheckParcel[];
  supplierName: string;
}) {
  return (
    <>
      <ul
        aria-label={`Parcelas pagas de ${supplierName}`}
        className="divide-y divide-border md:hidden"
      >
        {parcels.map((parcel) => (
          <MobileParcelRow key={parcel.id} parcel={parcel} />
        ))}
      </ul>
      <Table className="max-md:hidden">
        <caption className="sr-only">Parcelas pagas de {supplierName} no período</caption>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Pedido</TableHead>
            <TableHead scope="col">Pago em</TableHead>
            <TableHead scope="col">Forma</TableHead>
            <TableHead scope="col" className="text-right">
              Valor pago
            </TableHead>
            <TableHead scope="col" className="text-right">
              Taxa esperada
            </TableHead>
            <TableHead scope="col" className="text-right">
              Chegou
            </TableHead>
            <TableHead scope="col">Situação da taxa</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {parcels.map((parcel) => (
            <ParcelRow key={parcel.id} parcel={parcel} />
          ))}
        </TableBody>
      </Table>
    </>
  );
}
