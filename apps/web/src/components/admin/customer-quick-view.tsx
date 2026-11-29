import { ArrowRightIcon, Login2Icon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { formatCents } from "@sellbridge/shared/money";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  CustomerIssueList,
  OnboardingProgress,
  SectionLabel,
  WeeklyOrders,
} from "@/components/admin/customer-health-parts";
import { CustomerContactDetails } from "@/components/admin/customer-contact-details";
import { CustomerTimeline } from "@/components/admin/customer-timeline";
import { AdminFacts } from "@/components/admin-console";
import { SmartDate } from "@/components/data/smart-date";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { RankedCustomer } from "@/features/admin/customer-ranking";
import { customerQueryOptions } from "@/features/admin/customers.queries";
import { useImpersonate } from "@/features/admin/use-impersonate";
import { cn } from "@/lib/utils";

function orderTrend(recent: number, previous: number): { label: string; className: string } {
  if (previous === 0) {
    return { label: recent > 0 ? "Novo" : "—", className: "text-muted-foreground" };
  }
  const change = Math.round(((recent - previous) / previous) * 100);
  if (change > 0) {
    return { label: `+${change}%`, className: "text-emerald-600 dark:text-emerald-400" };
  }
  if (change < 0) {
    return { label: `${change}%`, className: "text-destructive" };
  }
  return { label: "0%", className: "text-muted-foreground" };
}

function ActivityFigures({ customer }: { customer: RankedCustomer }) {
  const trend = orderTrend(customer.recentOrders, customer.previousOrders);
  return (
    <AdminFacts
      columns={2}
      facts={[
        {
          key: "revenue",
          label: "Receita (30 dias)",
          value: <span className="tabular-nums">{formatCents(customer.recentRevenueCents)}</span>,
        },
        {
          key: "orders",
          label: "Pedidos sobre o mês anterior",
          value: (
            <span className="tabular-nums">
              {customer.recentOrders}{" "}
              <span className={cn("text-footnote font-medium", trend.className)}>
                {trend.label}
              </span>
            </span>
          ),
        },
      ]}
    />
  );
}

/** Weekly orders and the timeline, read from the full record once it arrives. */
function ActivityDetail({ customer }: { customer: RankedCustomer }) {
  const detail = useQuery(customerQueryOptions(customer.id));
  return (
    <>
      <div>
        <SectionLabel>Pedidos por semana</SectionLabel>
        {detail.data === undefined ? (
          <Skeleton className="h-14 rounded-xl" aria-label="Carregando pedidos" />
        ) : (
          <WeeklyOrders weeks={detail.data.weeklyOrders} />
        )}
      </div>
      <div>
        <SectionLabel>Linha do tempo</SectionLabel>
        {detail.data === undefined ? (
          <Skeleton className="h-24 rounded-xl" aria-label="Carregando linha do tempo" />
        ) : (
          <CustomerTimeline customer={customer} events={detail.data.events} />
        )}
      </div>
    </>
  );
}

/** Billing address behind the eye and the phone, which only admins receive. */
function ContactSection({ customerId }: { customerId: string }) {
  const detail = useQuery(customerQueryOptions(customerId));
  return (
    <div>
      <SectionLabel>Cobrança e contato</SectionLabel>
      {detail.data === undefined ? (
        <Skeleton className="h-24 rounded-xl" aria-label="Carregando contato" />
      ) : (
        <CustomerContactDetails contact={detail.data.contact} />
      )}
    </div>
  );
}

function QuickViewHeader({ customer, isSelf }: { customer: RankedCustomer; isSelf: boolean }) {
  const { impersonate, pendingUserId } = useImpersonate();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-footnote text-muted-foreground">
        {customer.lastSeenAt === null ? (
          "Nenhum acesso registrado"
        ) : (
          <>
            Último acesso <SmartDate date={customer.lastSeenAt} />
          </>
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" asChild>
          <Link to="/admin/clientes/$userId" params={{ userId: customer.id }}>
            Ficha completa
            <Icon icon={ArrowRightIcon} aria-hidden="true" />
          </Link>
        </Button>
        <Button
          size="sm"
          disabled={isSelf || customer.banned || pendingUserId !== null}
          onClick={() => void impersonate(customer.id)}
        >
          <Icon icon={Login2Icon} aria-hidden="true" />
          {pendingUserId === customer.id ? "Entrando…" : "Entrar como cliente"}
        </Button>
      </div>
    </div>
  );
}

/**
 * Opens under a customer's row: what needs doing for them, each with the button that does it,
 * how far they got in the first steps and how their sales are moving. An inset well, not a card,
 * so it reads as part of its row; the full record is one link away for edits.
 */
export function CustomerQuickView({
  customer,
  isSelf,
}: {
  customer: RankedCustomer;
  isSelf: boolean;
}) {
  const { health } = customer;
  return (
    <section
      aria-label={`Resumo de ${customer.name}`}
      className="space-y-5 rounded-xl bg-muted/50 p-5"
    >
      <QuickViewHeader customer={customer} isSelf={isSelf} />
      <div className="grid gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          <div>
            <SectionLabel>Precisa de você</SectionLabel>
            <div className="-mx-5">
              <CustomerIssueList customer={customer} issues={health.issues} />
            </div>
          </div>
          <div>
            <SectionLabel>Primeiros passos</SectionLabel>
            <OnboardingProgress completed={health.completedSteps} />
          </div>
          <ContactSection customerId={customer.id} />
        </div>
        <div className="space-y-6">
          <ActivityFigures customer={customer} />
          <ActivityDetail customer={customer} />
        </div>
      </div>
    </section>
  );
}
