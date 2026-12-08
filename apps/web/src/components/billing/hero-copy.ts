import { FREE_SALE_LIMIT, type BillingPlan } from "@sellbridge/shared/billing";
import { formatCents } from "@sellbridge/shared/money";
import { billingNoticeCopy } from "@/features/billing/billing-notice";
import { listingsLabel, storesLabel } from "@/features/billing/plan-pitch";
import {
  dateLabel,
  hasLiveSubscription,
  lastDayLabel,
  planById,
  usesCourtesyPlan,
  type BillingData,
} from "./billing-data";
import type { HeroState } from "./hero-state";

type Subscription = NonNullable<BillingData["subscription"]>;

export interface HeroBadge {
  label: string;
  tone: "brand" | "muted" | "danger";
}

export interface HeroCopy {
  badge: HeroBadge | null;
  title: string;
  lines: string[];
}

const AFTER_NO_PLAN =
  "Seus anúncios e envios em andamento continuam no ar. Com um plano, você volta a registrar vendas, conectar lojas e publicar anúncios.";

function methodLabel(method: string | null): string {
  return method === "credit_card" ? "no cartão" : "por Pix";
}

/** What happens next with a paid subscription, in plain sentences. */
export function subscriptionLines(subscription: Subscription, live: boolean): string[] {
  const lines: string[] = [];
  if (live && subscription.status === "active" && subscription.periodEnd !== null) {
    const method = methodLabel(subscription.paymentMethod);
    lines.push(`Próxima mensalidade em ${lastDayLabel(subscription.periodEnd)}, ${method}.`);
  }
  if (subscription.cancelAtPeriodEnd && subscription.periodEnd !== null) {
    lines.push(`A assinatura foi cancelada e vale até ${lastDayLabel(subscription.periodEnd)}.`);
  }
  const scheduled = planById(subscription.scheduledPlan);
  if (scheduled !== null && subscription.scheduledPlanAt !== null) {
    lines.push(`O ${scheduled.name} começa em ${dateLabel(subscription.scheduledPlanAt)}.`);
  }
  return lines;
}

/** What a courtesy plan means for the account: no charge, until when, and what comes after. */
export function courtesyLines(data: BillingData): string[] {
  const { courtesy } = data;
  if (courtesy === null) return [];
  const plan = planById(courtesy.planId);
  const until =
    courtesy.expiresAt === null
      ? "sem data para acabar"
      : `até ${lastDayLabel(courtesy.expiresAt)}`;
  if (!usesCourtesyPlan(data)) {
    if (plan === null) return [];
    return [`Quando o mês pago acabar, você continua no ${plan.name} por cortesia, ${until}.`];
  }
  const lines = [`Presente do SellBridge: você não paga mensalidade. Vale ${until}.`];
  if (data.access.kind === "transition") {
    lines.push(`Os limites do plano começam em ${dateLabel(data.access.until)}.`);
  }
  return lines;
}

function planBadge(data: BillingData): HeroBadge {
  const subscription = data.subscription;
  if (subscription?.cancelAtPeriodEnd === true && subscription.periodEnd !== null) {
    return { label: `Termina em ${lastDayLabel(subscription.periodEnd)}`, tone: "muted" };
  }
  return { label: "Ativo", tone: "brand" };
}

function paymentCopy(data: BillingData, plan: BillingPlan | null): HeroCopy {
  const badge: HeroBadge = { label: "Pagamento pendente", tone: "danger" };
  const notice = data.notice === null ? null : billingNoticeCopy(data.notice);
  if (notice !== null && notice.tone === "danger") {
    return { badge, title: notice.title, lines: [notice.description] };
  }
  const upgrade = planById(data.subscription?.upgradePlan);
  if (upgrade !== null) {
    return {
      badge,
      title: `Falta pagar a diferença do ${upgrade.name}`,
      lines: ["Assim que o pagamento cair, o plano novo libera na hora."],
    };
  }
  const waiting = planById(data.subscription?.plan) ?? plan;
  const title = waiting === null ? "Falta pagar a mensalidade" : `Falta pagar o ${waiting.name}`;
  return { badge, title, lines: ["Assim que o pagamento cair, seu plano libera na hora."] };
}

function freeTitle(salesLeft: number): string {
  if (salesLeft === 1) return "Falta 1 venda grátis";
  return `Faltam ${salesLeft} vendas grátis`;
}

function transitionTitle(daysLeft: number): string {
  if (daysLeft <= 1) return "Último dia para escolher seu plano";
  return `Faltam ${daysLeft} dias para escolher seu plano`;
}

function chooseTitle(data: BillingData): string {
  if (data.notice?.kind === "free_sales_exhausted") {
    return `Você usou as ${FREE_SALE_LIMIT} vendas grátis`;
  }
  if (data.notice?.kind === "store_free_sales_used") {
    return "Esta loja já usou as vendas grátis em outra conta";
  }
  return "Escolha um plano para continuar vendendo";
}

/** The badge, title and sentences at the top of the page, for each state of the account. */
export function heroCopy(state: HeroState, data: BillingData): HeroCopy {
  if (state.kind === "off") {
    return {
      badge: { label: "Planos em breve", tone: "muted" },
      title: "Tudo liberado",
      lines: ["Os planos ainda não começaram. Até lá, você usa tudo sem limite e sem pagar nada."],
    };
  }
  if (state.kind === "courtesy") {
    const title = state.plan === null ? "Plano de cortesia" : `Seu plano: ${state.plan.name}`;
    return {
      badge: { label: "Cortesia, sem cobrança", tone: "brand" },
      title,
      lines: courtesyLines(data),
    };
  }
  if (state.kind === "pay") return paymentCopy(data, state.plan);
  if (state.kind === "plan") {
    const live = hasLiveSubscription(data);
    const paid = data.subscription === null ? [] : subscriptionLines(data.subscription, live);
    const lines = [...paid, ...courtesyLines(data)];
    return { badge: planBadge(data), title: `Você está no ${state.plan.name}`, lines };
  }
  if (state.kind === "free") {
    const lines = [
      `Depois delas, vendas novas precisam de um plano. Assine agora e continue vendendo sem pausa.`,
    ];
    return {
      badge: { label: "Período grátis", tone: "brand" },
      title: freeTitle(state.salesLeft),
      lines,
    };
  }
  if (state.kind === "transition") {
    const lines = [
      `Até ${lastDayLabel(state.until)}, tudo segue liberado. Depois, vendas novas precisam de um plano.`,
    ];
    return {
      badge: { label: "Tudo liberado por enquanto", tone: "brand" },
      title: transitionTitle(state.daysLeft),
      lines,
    };
  }
  return { badge: null, title: chooseTitle(data), lines: [AFTER_NO_PLAN] };
}

/** "Assinar o Start por R$ 97/mês": the offer with its price on the button. */
export function offerLabel(plan: BillingPlan, priceCents: number): string {
  return `Assinar o ${plan.name} por ${formatCents(priceCents)}/mês`;
}

/** Why the offered plan, in one sentence the reseller can check. */
export function offerReason(
  plan: BillingPlan,
  usage: { stores: number; listings: number },
): string {
  const fits = usage.stores <= plan.stores && usage.listings <= plan.listings;
  const room = `${storesLabel(plan.stores)} e ${listingsLabel(plan.listings)}`;
  if (!fits) return `O ${plan.name} é o maior plano: ${room}.`;
  return `Indicado para você: o ${plan.name} cabe no que você usa hoje, com ${room}.`;
}
