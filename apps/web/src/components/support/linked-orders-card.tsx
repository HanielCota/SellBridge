import type { LinkedOrder } from "@sellbridge/database/repositories";
import { formatCents } from "@sellbridge/shared/money";
import { AdminPanel, AdminRows } from "@/components/admin-console";
import { SmartDate } from "@/components/data/smart-date";
import { OrderStatusBadge } from "@/components/reports/order-status-badge";
import {
  hasTicketSubject,
  TicketSubjectList,
  type TicketSubjectLabels,
} from "@/components/support/ticket-subject";

function LinkedOrderItem({ order }: { order: LinkedOrder }) {
  return (
    <li className="space-y-1 px-5 py-3">
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0 truncate text-sm font-medium">#{order.externalOrderId}</span>
        <OrderStatusBadge status={order.status} />
      </div>
      <p className="truncate text-xs text-muted-foreground">
        {order.storeName} · {formatCents(order.totalCents)}
      </p>
      <p className="text-xs text-muted-foreground">
        Vendido <SmartDate date={order.orderedAt} />
        {order.buyerName ? ` para ${order.buyerName}` : ""}
      </p>
    </li>
  );
}

function LinkedOrderList({ orders }: { orders: readonly LinkedOrder[] }) {
  return (
    <AdminRows label="Pedidos vinculados">
      {orders.map((order) => (
        <LinkedOrderItem key={order.orderId} order={order} />
      ))}
    </AdminRows>
  );
}

/**
 * For the support team: the store and listing the ticket is about and the orders the reseller
 * linked, read-only, each in its own panel; nothing when there is none.
 */
export function LinkedOrdersCard({
  orders,
  subject,
}: {
  orders: readonly LinkedOrder[];
  subject: TicketSubjectLabels;
}) {
  return (
    <>
      {hasTicketSubject(subject) ? (
        <AdminPanel title="Sobre" label="Sobre">
          <TicketSubjectList subject={subject} />
        </AdminPanel>
      ) : null}
      {orders.length === 0 ? null : (
        <AdminPanel
          title="Pedidos vinculados"
          label="Pedidos vinculados"
          count={orders.length}
          flush
        >
          <LinkedOrderList orders={orders} />
        </AdminPanel>
      )}
    </>
  );
}
