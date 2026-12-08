import { HELP_ISSUE_KINDS, ISSUE_SEVERITY } from "@sellbridge/shared/customer-health";
import type { CustomerIssueKind, CustomersSearch } from "@sellbridge/shared/schemas";
import { AdminStats, type AdminStat } from "@/components/admin-console";
import { SEVERITY_TONE } from "@/components/admin/issue-style";
import type { IssueCounts } from "@/features/admin/customer-ranking";
import { ISSUE_KIND_LABELS } from "@/features/admin/issue-copy";

/** The problems that stop a customer from selling, in the order the team should look at them. */
const URGENT_KINDS: readonly CustomerIssueKind[] = HELP_ISSUE_KINDS;

const wholeNumber = new Intl.NumberFormat("pt-BR");

interface AttentionCounts {
  issueCounts: IssueCounts;
  needingAttention: number;
}

function needingAttentionStat(counts: AttentionCounts): AdminStat {
  return {
    key: "attention",
    label: "Precisam de ajuda",
    value: wholeNumber.format(counts.needingAttention),
    hint: "Abrir pendências",
    ...(counts.needingAttention > 0 ? { tone: "warning" as const } : {}),
    to: "/admin/clientes",
    search: { view: "issues" },
  };
}

/** A kind's cell filters the list to its customers; pressed again, it clears the filter. */
function issueStat(kind: CustomerIssueKind, count: number, search: CustomersSearch): AdminStat {
  const isActive = search.issue === kind;
  return {
    key: kind,
    label: ISSUE_KIND_LABELS[kind],
    value: wholeNumber.format(count),
    ...(isActive ? { hint: "Filtro ativo" } : {}),
    ...(count > 0 ? { tone: SEVERITY_TONE[ISSUE_SEVERITY[kind]] } : {}),
    to: "/admin/clientes",
    search: { ...search, issue: isActive ? undefined : kind, page: 1, open: undefined },
  };
}

/**
 * Sign-ups stuck in the first steps, kept out of "Precisam de ajuda": they open in the list
 * closest to finishing first. Pressed again, the filter clears.
 */
function stalledSignupStat(count: number, search: CustomersSearch): AdminStat {
  const isActive = search.issue === "onboarding";
  return {
    key: "stalled-signup",
    label: "Cadastro parado",
    value: wholeNumber.format(count),
    hint: isActive ? "Filtro ativo" : "Mais adiantados primeiro",
    to: "/admin/clientes",
    search: isActive
      ? { ...search, issue: undefined, sort: "health", page: 1, open: undefined }
      : { ...search, view: "list", issue: "onboarding", sort: "setup", page: 1, open: undefined },
  };
}

/** The numbers that say where to start: who needs help, and the problems that stop sales. */
export function CustomerAttentionStats({
  counts,
  search,
}: {
  counts: AttentionCounts;
  search: CustomersSearch;
}) {
  const stats = [
    needingAttentionStat(counts),
    ...URGENT_KINDS.map((kind) => issueStat(kind, counts.issueCounts[kind], search)),
    stalledSignupStat(counts.issueCounts.onboarding, search),
  ];
  return <AdminStats label="Quem precisa de ajuda" stats={stats} />;
}
