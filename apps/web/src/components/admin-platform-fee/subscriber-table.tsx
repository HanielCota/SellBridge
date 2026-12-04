import type { PlatformSubscriber } from "@sellbridge/database/repositories";
import { AdminStatus } from "@/components/admin-console";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  calendarDay,
  planName,
  subscriberSituation,
} from "@/features/admin-platform-fee/revenue-text";

function SubscriberRow({ subscriber }: { subscriber: PlatformSubscriber }) {
  const situation = subscriberSituation(subscriber);
  return (
    <TableRow>
      <th scope="row" className="px-4 py-4 text-left font-medium first:pl-6">
        {subscriber.tenantName}
      </th>
      <TableCell>{planName(subscriber.plan)}</TableCell>
      <TableCell className="tabular-nums">{calendarDay(subscriber.firstPaidOn)}</TableCell>
      <TableCell>
        <AdminStatus tone={situation.tone} label={situation.label} />
      </TableCell>
    </TableRow>
  );
}

function MobileSubscriberRow({ subscriber }: { subscriber: PlatformSubscriber }) {
  const situation = subscriberSituation(subscriber);
  return (
    <li className="space-y-1.5 px-4 py-3">
      <p className="font-medium">{subscriber.tenantName}</p>
      <p className="text-sm tabular-nums">
        Plano {planName(subscriber.plan)} · Assina desde {calendarDay(subscriber.firstPaidOn)}
      </p>
      <AdminStatus tone={situation.tone} label={situation.label} />
    </li>
  );
}

/** One line per account paying a plan: which plan, since when and whether it is up to date. */
export function SubscriberTable({ subscribers }: { subscribers: readonly PlatformSubscriber[] }) {
  return (
    <>
      <ul aria-label="Assinantes" className="divide-y divide-border md:hidden">
        {subscribers.map((subscriber) => (
          <MobileSubscriberRow key={subscriber.tenantId} subscriber={subscriber} />
        ))}
      </ul>
      <Table className="max-md:hidden">
        <caption className="sr-only">Revendedores que pagam um plano</caption>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Revendedor</TableHead>
            <TableHead scope="col">Plano</TableHead>
            <TableHead scope="col">Assina desde</TableHead>
            <TableHead scope="col">Mensalidade</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {subscribers.map((subscriber) => (
            <SubscriberRow key={subscriber.tenantId} subscriber={subscriber} />
          ))}
        </TableBody>
      </Table>
    </>
  );
}
