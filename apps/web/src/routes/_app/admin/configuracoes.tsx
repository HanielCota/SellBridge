import { hasStaffPermission } from "@sellbridge/shared/staff-access";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { DispatchCutoffCard } from "@/components/admin-settings/dispatch-cutoff-card";
import { ContractSigningCard } from "@/components/admin-settings/contract-signing-card";
import { RequireReceivingAccountCard } from "@/components/admin-settings/require-receiving-account-card";
import { ReceivingRulesCard } from "@/components/admin-settings/receiving-rules-card";
import { ReturnAnswerDaysCard } from "@/components/admin-settings/return-answer-days-card";
import { RuleGroup } from "@/components/admin-settings/setting-rule";
import { SignupRulesCard } from "@/components/admin-settings/signup-rules-card";
import {
  AdminPage,
  AdminSection,
  AdminSections,
  AdminStats,
  type AdminStat,
} from "@/components/admin-console";
import {
  settingsSummary,
  tallyLabel,
  type SettingsSection,
  type SettingsSummary,
  type SwitchRuleState,
} from "@/features/admin-settings/settings-summary";
import { contractSigningSettingsQueryOptions } from "@/features/contract-signing/contract-signing.queries";
import { dispatchCutoffQueryOptions } from "@/features/dispatch-cutoff/dispatch-cutoff.queries";
import { returnAnswerDaysQueryOptions } from "@/features/returns/returns.queries";
import { signupRulesQueryOptions } from "@/features/signup-rules/signup-rules.queries";
import { requireReceivingAccountQueryOptions } from "@/features/supplier-approval/approval.queries";
import { receivingRulesQueryOptions } from "@/features/supplier-payments/receiving-rules.queries";
import { prefetchOnServer } from "@/lib/prefetch";
import { formatShortDate } from "@/lib/relative-time";

/** Platform-wide values (money): admins only; the rest of the team lands on the inbox. */
export const Route = createFileRoute("/_app/admin/configuracoes")({
  beforeLoad: ({ context }) => {
    if (!hasStaffPermission(context.session.user.role, "settings.manage")) {
      throw redirect({ to: "/admin/chamados" });
    }
  },
  loader: ({ context }) =>
    Promise.all([
      prefetchOnServer(context.queryClient, receivingRulesQueryOptions()),
      prefetchOnServer(context.queryClient, requireReceivingAccountQueryOptions()),
      prefetchOnServer(context.queryClient, signupRulesQueryOptions()),
      prefetchOnServer(context.queryClient, contractSigningSettingsQueryOptions()),
      prefetchOnServer(context.queryClient, dispatchCutoffQueryOptions()),
      prefetchOnServer(context.queryClient, returnAnswerDaysQueryOptions()),
    ]),
  head: () => ({ meta: [{ title: "Configurações (equipe) | SellBridge" }] }),
  component: SettingsPage,
});

/** Every switch of the page as the summary counts it; empty until all of them loaded. */
function useSwitchRules(): SwitchRuleState[] | null {
  const receiving = useQuery(receivingRulesQueryOptions()).data;
  const approval = useQuery(requireReceivingAccountQueryOptions()).data;
  const signup = useQuery(signupRulesQueryOptions()).data;
  const contract = useQuery(contractSigningSettingsQueryOptions()).data;
  const cutoff = useQuery(dispatchCutoffQueryOptions()).data;
  if (
    receiving === undefined ||
    approval === undefined ||
    signup === undefined ||
    contract === undefined ||
    cutoff === undefined
  ) {
    return null;
  }
  return [
    {
      section: "receiving",
      on: receiving.requireReceivingAccount,
      money: true,
      since: receiving.requireReceivingAccount ? receiving.receivingAccountSince : null,
    },
    {
      section: "receiving",
      on: receiving.paymentBeforePreparing,
      money: true,
      since: receiving.paymentBeforePreparing ? receiving.paymentBeforePreparingSince : null,
    },
    { section: "receiving", on: approval.required, money: true, since: null },
    { section: "signup", on: signup !== null, money: false, since: signup },
    { section: "signup", on: contract.required, money: false, since: contract.requiredSince },
    { section: "deadlines", on: cutoff.enabled, money: false, since: cutoff.since },
  ];
}

function summaryStats(summary: SettingsSummary): AdminStat[] {
  return [
    {
      key: "rules",
      label: "Regras ligadas",
      value: `${summary.rules.on} de ${summary.rules.total}`,
    },
    {
      key: "money",
      label: "Regras de dinheiro ligadas",
      value: `${summary.money.on} de ${summary.money.total}`,
      tone: summary.money.on > 0 ? "warning" : "neutral",
    },
    {
      key: "last",
      label: "Última regra ligada",
      value: summary.lastTurnedOn === null ? "Nenhuma" : formatShortDate(summary.lastTurnedOn),
    },
  ];
}

const SECTIONS: readonly { key: SettingsSection; title: string; description: string }[] = [
  {
    key: "receiving",
    title: "Recebimento",
    description:
      "Como o dinheiro das vendas chega aos fornecedores. Ligue só quando o Asaas estiver funcionando.",
  },
  {
    key: "signup",
    title: "Cadastro e contratos",
    description: "Quem pode se cadastrar como fornecedor e como os contratos são assinados.",
  },
  {
    key: "deadlines",
    title: "Prazos",
    description: "Quando o marketplace não manda a data, estes prazos valem.",
  },
];

const SECTION_RULES: Record<SettingsSection, () => React.JSX.Element> = {
  receiving: () => (
    <>
      <ReceivingRulesCard />
      <RequireReceivingAccountCard />
    </>
  ),
  signup: () => (
    <>
      <SignupRulesCard />
      <ContractSigningCard />
    </>
  ),
  deadlines: () => (
    <>
      <DispatchCutoffCard />
      <ReturnAnswerDaysCard />
    </>
  ),
};

function sectionDescription(
  description: string,
  summary: SettingsSummary | null,
  key: SettingsSection,
) {
  return summary === null ? description : `${tallyLabel(summary.sections[key])}. ${description}`;
}

/**
 * One line per platform rule, grouped by topic. A switch saves the moment its consequence is
 * confirmed and offers "Desfazer"; there is no "Salvar" button.
 */
function SettingsPage() {
  const rules = useSwitchRules();
  const summary = rules === null ? null : settingsSummary(rules);
  return (
    <AdminPage
      title="Configurações"
      description="Regras que valem para toda a plataforma. Cada mudança vale na hora."
    >
      {summary === null ? null : (
        <AdminStats label="Resumo das regras" stats={summaryStats(summary)} />
      )}
      <AdminSections>
        {SECTIONS.map((section) => {
          const Rules = SECTION_RULES[section.key];
          return (
            <AdminSection
              key={section.key}
              title={section.title}
              description={sectionDescription(section.description, summary, section.key)}
            >
              <RuleGroup>
                <Rules />
              </RuleGroup>
            </AdminSection>
          );
        })}
      </AdminSections>
    </AdminPage>
  );
}
