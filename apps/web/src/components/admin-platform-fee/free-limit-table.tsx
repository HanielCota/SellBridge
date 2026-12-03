import type { ResellerNearFreeLimit } from "@sellbridge/database/repositories";
import { AdminStatus } from "@/components/admin-console";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { freeLimitSituation } from "@/features/admin-platform-fee/revenue-text";

function ResellerRow({ reseller }: { reseller: ResellerNearFreeLimit }) {
  const situation = freeLimitSituation(reseller.salesUsed);
  return (
    <TableRow>
      <th scope="row" className="px-4 py-4 text-left font-medium first:pl-6">
        {reseller.tenantName}
      </th>
      <TableCell>
        <AdminStatus tone={situation.tone} label={situation.label} />
      </TableCell>
      <TableCell className="text-muted-foreground">{situation.detail}</TableCell>
    </TableRow>
  );
}

function MobileResellerRow({ reseller }: { reseller: ResellerNearFreeLimit }) {
  const situation = freeLimitSituation(reseller.salesUsed);
  return (
    <li className="space-y-1.5 px-4 py-3">
      <p className="font-medium">{reseller.tenantName}</p>
      <AdminStatus tone={situation.tone} label={situation.label} />
      <p className="text-xs text-muted-foreground">{situation.detail}</p>
    </li>
  );
}

/** One line per reseller with no plan about to use, or done using, the free sales. */
export function FreeLimitTable({ resellers }: { resellers: readonly ResellerNearFreeLimit[] }) {
  return (
    <>
      <ul
        aria-label="Perto do limite das vendas grátis"
        className="divide-y divide-border md:hidden"
      >
        {resellers.map((reseller) => (
          <MobileResellerRow key={reseller.tenantId} reseller={reseller} />
        ))}
      </ul>
      <Table className="max-md:hidden">
        <caption className="sr-only">Revendedores sem plano perto das vendas grátis</caption>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Revendedor</TableHead>
            <TableHead scope="col">Vendas grátis</TableHead>
            <TableHead scope="col">O que falta</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {resellers.map((reseller) => (
            <ResellerRow key={reseller.tenantId} reseller={reseller} />
          ))}
        </TableBody>
      </Table>
    </>
  );
}
