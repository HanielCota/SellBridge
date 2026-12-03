import { formatCents } from "@sellbridge/shared/money";
import { AdminPanel, AdminStats, type AdminStat } from "@/components/admin-console";
import { CustomerAccess } from "@/components/admin/customer-access";
import { CustomerCourtesy } from "@/components/admin/customer-courtesy";
import {
  CustomerIssueList,
  OnboardingProgress,
  SectionLabel,
  WeeklyOrders,
} from "@/components/admin/customer-health-parts";
import { CustomerProfileForm } from "@/components/admin/customer-profile-form";
import { CustomerStores } from "@/components/admin/customer-stores";
import { CustomerTimeline } from "@/components/admin/customer-timeline";
import { TrendBadge } from "@/components/reports/figures";
import type { adminGetCustomer } from "@/features/admin/customers.functions";
import type { CustomerSection } from "@/features/admin/customer-sections";

export type CustomerDetail = Awaited<ReturnType<typeof adminGetCustomer>>;

interface SectionProps {
  detail: CustomerDetail;
  isSelf: boolean;
}

const wholeNumber = new Intl.NumberFormat("pt-BR");

/** What unblocks this customer now, each with its button, and how far the first steps got. */
function AttentionPanel({ detail }: { detail: CustomerDetail }) {
  const { customer, health } = detail;
  return (
    <AdminPanel
      title="Precisa de você"
      description="O que destrava este cliente agora."
      count={health.issues.length}
      flush
    >
      <CustomerIssueList customer={customer} issues={health.issues} />
      <div className="border-t border-border px-5 py-4">
        <SectionLabel>Primeiros passos</SectionLabel>
        <OnboardingProgress completed={health.completedSteps} />
      </div>
    </AdminPanel>
  );
}

function activityStats(detail: CustomerDetail): AdminStat[] {
  const { customer, summary } = detail;
  return [
    { key: "revenue", label: "Receita", value: formatCents(customer.recentRevenueCents) },
    { key: "profit", label: "Lucro", value: formatCents(summary?.profitCents ?? 0) },
    {
      key: "orders",
      label: "Pedidos",
      value: wholeNumber.format(customer.recentOrders),
      hint: (
        <TrendBadge
          current={customer.recentOrders}
          previous={customer.previousOrders}
          suffix="sobre o mês anterior"
        />
      ),
    },
    {
      key: "listings",
      label: "Publicações ativas",
      value: wholeNumber.format(customer.publishedListings),
      hint: `${wholeNumber.format(customer.failedListings)} com erro`,
      ...(customer.failedListings > 0 ? { tone: "danger" as const } : {}),
    },
    {
      key: "tickets",
      label: "Chamados abertos",
      value: wholeNumber.format(detail.openTickets),
      ...(detail.openTickets > 0 ? { tone: "info" as const } : {}),
    },
  ];
}

/** Visão geral: what needs the team, then the last 30 days in numbers and their weekly rhythm. */
function OverviewSection({ detail }: { detail: CustomerDetail }) {
  return (
    <>
      <AttentionPanel detail={detail} />
      <AdminStats label="Últimos 30 dias" stats={activityStats(detail)} />
      <AdminPanel
        title="Pedidos por semana"
        description={`Ritmo de vendas nas últimas ${detail.weeklyOrders.length} semanas.`}
      >
        <WeeklyOrders weeks={detail.weeklyOrders} className="h-24" />
      </AdminPanel>
    </>
  );
}

/** Conta: who the customer is to the app (name, e-mail), how they get in, and their plan gift. */
function AccountSection({ detail, isSelf }: SectionProps) {
  const { customer, access } = detail;
  return (
    <>
      <CustomerProfileForm
        key={`${customer.name}-${customer.email}`}
        userId={customer.id}
        name={customer.name}
        email={customer.email}
        locked={!access.canManage}
      />
      <CustomerAccess
        userId={customer.id}
        name={customer.name}
        role={customer.role}
        banned={customer.banned}
        banReason={customer.banReason}
        email={customer.email}
        emailVerified={customer.emailVerified}
        isSelf={isSelf}
        canManage={access.canManage}
        canGrantTeamRoles={access.canGrantTeamRoles}
      />
      {detail.courtesy === null ? null : (
        <CustomerCourtesy
          userId={customer.id}
          view={detail.courtesy}
          canGrant={access.canGrantCourtesy}
        />
      )}
    </>
  );
}

/**
 * Histórico: what the team did to the account. Account creation and last access are left out:
 * the facts rail already shows both.
 */
function HistorySection({ detail }: { detail: CustomerDetail }) {
  return (
    <AdminPanel title="Linha do tempo" description="O que a equipe fez nesta conta e quando.">
      {detail.events.length === 0 ? (
        <p className="text-sm text-muted-foreground">A equipe ainda não mexeu nesta conta.</p>
      ) : (
        <CustomerTimeline
          customer={detail.customer}
          events={detail.events}
          withMilestones={false}
        />
      )}
    </AdminPanel>
  );
}

/** The open section of the customer record; each does one job. */
export function CustomerRecordSection({
  section,
  detail,
  isSelf,
}: SectionProps & { section: CustomerSection }) {
  if (section === "lojas") {
    return <CustomerStores userId={detail.customer.id} stores={detail.stores} />;
  }
  if (section === "conta") {
    return <AccountSection detail={detail} isSelf={isSelf} />;
  }
  if (section === "historico") {
    return <HistorySection detail={detail} />;
  }
  return <OverviewSection detail={detail} />;
}

/** Tab counts from the record already loaded: open issues and connected shops. */
export function customerSectionCounts(
  detail: CustomerDetail,
): Partial<Record<CustomerSection, number>> {
  return { geral: detail.health.issues.length, lojas: detail.stores.length };
}
