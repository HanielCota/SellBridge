import { hasStaffPermission } from "@sellbridge/shared/staff-access";
import { CustomerAiCost } from "@/components/admin/customer-ai-cost";
import { Login2Icon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { isStaffRole } from "@sellbridge/shared/staff-access";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  AdminDetailLayout,
  AdminFacts,
  AdminPage,
  AdminPanel,
  AdminStatus,
  AdminTabs,
  type AdminFact,
  type AdminTab,
} from "@/components/admin-console";
import { CustomerScore } from "@/components/admin/customer-cells";
import { CustomerContactDetails } from "@/components/admin/customer-contact-details";
import { CustomerHolderCard } from "@/components/admin/customer-holder-card";
import { CustomerNoticeButton } from "@/components/admin/customer-notice-dialog";
import {
  CustomerRecordSection,
  customerSectionCounts,
  type CustomerDetail,
} from "@/components/admin/customer-record-sections";
import { SmartDate } from "@/components/data/smart-date";
import { ErrorState } from "@/components/feedback/error-state";
import { Button } from "@/components/ui/button";
import { DisabledHint } from "@/components/ui/hint";
import {
  AdminDetailSkeleton,
  AdminTabsSkeleton,
} from "@/components/admin-console/admin-detail-skeleton";
import {
  CUSTOMER_SECTION_LABELS,
  CUSTOMER_SECTIONS,
  customerRecordSearchSchema,
  openCustomerSection,
} from "@/features/admin/customer-sections";
import { customerQueryOptions } from "@/features/admin/customers.queries";
import { useImpersonate } from "@/features/admin/use-impersonate";
import { roleLabel } from "@/features/auth/account-label";
import { errorMessage } from "@/lib/errors";
import { prefetchOnServer } from "@/lib/prefetch";

export const Route = createFileRoute("/_app/admin/clientes/$userId")({
  validateSearch: customerRecordSearchSchema,
  loader: ({ context, params }) =>
    prefetchOnServer(context.queryClient, customerQueryOptions(params.userId)),
  head: () => ({ meta: [{ title: "Cliente (equipe) | SellBridge" }] }),
  component: CustomerPage,
});

/** Opens the app as the customer; everything done there is done on their account. */
function ImpersonateButton({
  userId,
  disabledReason,
}: {
  userId: string;
  disabledReason: string | null;
}) {
  const { impersonate, pendingUserId } = useImpersonate();
  return (
    <DisabledHint reason={disabledReason ?? undefined}>
      <Button
        disabled={disabledReason !== null || pendingUserId !== null}
        onClick={() => void impersonate(userId)}
      >
        <Icon icon={Login2Icon} aria-hidden="true" />
        {pendingUserId === null ? "Entrar como cliente" : "Entrando…"}
      </Button>
    </DisabledHint>
  );
}

/** Why "Entrar como cliente" is off, or null when it is available. */
function impersonationBlocker(detail: CustomerDetail, isSelf: boolean) {
  const { customer, access } = detail;
  if (customer.banned) {
    return "Desbloqueie a conta para entrar como o cliente";
  }
  if (isSelf) {
    return "Esta é a sua conta";
  }
  if (isStaffRole(customer.role)) {
    return "Contas da equipe não podem ser acessadas como cliente";
  }
  if (!access.canManage) {
    return "Só um dono da plataforma entra nesta conta";
  }
  return null;
}

/** Why the team can't open a ticket for this account, or null when it can (the server checks too). */
function noticeBlocker(detail: CustomerDetail): string | null {
  const { customer } = detail;
  if (isStaffRole(customer.role)) {
    return "Contas da equipe não recebem chamados";
  }
  if (customer.banned) {
    return "Desbloqueie a conta para abrir um chamado";
  }
  if (customer.tenantId === null || customer.tenantId === "") {
    return "O cliente ainda não criou a loja no SellBridge";
  }
  return null;
}

/** The name and the one state that changes what the team can do: blocked or active. */
function CustomerTitle({ detail }: { detail: CustomerDetail }) {
  const { customer } = detail;
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="min-w-0">{customer.name}</span>
      <AdminStatus
        tone={customer.banned ? "danger" : "success"}
        label={customer.banned ? "Bloqueado" : "Ativo"}
      />
    </span>
  );
}

function LastSeen({ lastSeenAt }: { lastSeenAt: Date | null }) {
  if (lastSeenAt === null) {
    return <>Nenhum acesso registrado</>;
  }
  return (
    <>
      Último acesso <SmartDate date={lastSeenAt} />
    </>
  );
}

/** The address the team writes to, flagged while the customer has not confirmed it. */
function ContactLine({ detail }: { detail: CustomerDetail }) {
  const { customer } = detail;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="min-w-0 break-all">{customer.email}</span>
      {customer.emailVerified ? null : <AdminStatus tone="warning" label="E-mail não confirmado" />}
    </span>
  );
}

function summaryFacts(detail: CustomerDetail): AdminFact[] {
  const { customer, access } = detail;
  return [
    {
      key: "role",
      label: "Papel",
      value: (
        <span className="flex flex-col items-start gap-1">
          {roleLabel(customer.role)}
          {access.isPlatformOwner ? <AdminStatus tone="info" label="Dono da plataforma" /> : null}
        </span>
      ),
    },
    { key: "seen", label: "Atividade", value: <LastSeen lastSeenAt={customer.lastSeenAt} /> },
    {
      key: "since",
      label: "Cliente desde",
      value: <SmartDate date={customer.createdAt} />,
    },
  ];
}

/** Who the customer is, in the rail: the health score first, then the record's key facts. */
function SummaryPanel({ detail }: { detail: CustomerDetail }) {
  return (
    <AdminPanel title="Resumo">
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <CustomerScore score={detail.health.score} size="lg" />
          <p className="text-footnote text-muted-foreground">
            Nota de saúde: abaixo de 40 é crítico; de 70 para cima, bem.
          </p>
        </div>
        <AdminFacts facts={summaryFacts(detail)} />
      </div>
    </AdminPanel>
  );
}

/** The facts rail: the same in every section, so switching sections never moves it. */
function FactsRail({ detail, showsAiCost }: { detail: CustomerDetail; showsAiCost: boolean }) {
  return (
    <>
      <SummaryPanel detail={detail} />
      <CustomerHolderCard
        hasHolder={detail.profile.hasHolder}
        starterSupplier={detail.profile.starterSupplier}
      />
      <AdminPanel title="Cobrança e contato">
        <CustomerContactDetails contact={detail.contact} />
      </AdminPanel>
      {showsAiCost ? <CustomerAiCost userId={detail.customer.id} /> : null}
    </>
  );
}

type CustomerRecordSearch = ReturnType<typeof Route.useSearch>;

/** One tab per section; each link keeps the customer and the rest of the address. */
function sectionTabs(detail: CustomerDetail, search: CustomerRecordSearch): AdminTab[] {
  const counts = customerSectionCounts(detail);
  return CUSTOMER_SECTIONS.map((section) => {
    const count = counts[section];
    return {
      key: section,
      label: CUSTOMER_SECTION_LABELS[section],
      link: {
        to: "/admin/clientes/$userId",
        params: { userId: detail.customer.id },
        search: { ...search, secao: section },
      },
      ...(count === undefined ? {} : { count }),
    };
  });
}

function CustomerPage() {
  const { userId } = Route.useParams();
  const search = Route.useSearch();
  const { session } = Route.useRouteContext();
  const query = useQuery(customerQueryOptions(userId));
  if (query.isPending) {
    return (
      <AdminPage
        back={{ to: "/admin/clientes", label: "Clientes" }}
        title="Cliente"
        tabs={<AdminTabsSkeleton />}
      >
        <AdminDetailSkeleton label="Carregando cliente" />
      </AdminPage>
    );
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  const detail = query.data;
  const isSelf = detail.customer.id === session.user.id;
  const section = openCustomerSection(search.secao);
  return (
    <AdminPage
      back={{ to: "/admin/clientes", label: "Clientes" }}
      title={<CustomerTitle detail={detail} />}
      description={<ContactLine detail={detail} />}
      tabs={
        <AdminTabs label="Seções da ficha" tabs={sectionTabs(detail, search)} current={section} />
      }
      actions={
        <div className="flex flex-wrap gap-2">
          <CustomerNoticeButton customer={detail.customer} disabledReason={noticeBlocker(detail)} />
          <ImpersonateButton
            userId={detail.customer.id}
            disabledReason={impersonationBlocker(detail, isSelf)}
          />
        </div>
      }
    >
      <AdminDetailLayout
        aside={
          <FactsRail
            detail={detail}
            showsAiCost={hasStaffPermission(session.user.role, "settings.manage")}
          />
        }
        main={<CustomerRecordSection section={section} detail={detail} isSelf={isSelf} />}
      />
    </AdminPage>
  );
}
