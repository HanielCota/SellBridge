import type { BillingPlan, BillingPlanId } from "@sellbridge/shared/billing";
import { formatCents } from "@sellbridge/shared/money";
import { Link } from "@tanstack/react-router";
import {
  CheckIcon,
  HeadphonesRoundSoundIcon,
  LockIcon,
  ShieldCheckIcon,
  Wallet2Icon,
} from "@/components/icons/solar";
import { Icon, type IconData } from "@/components/icons/icon";
import { Badge } from "@/components/ui/badge";
import { overLimitWarning, priceParts, recommendedPlan } from "@/features/billing/plan-choice";
import {
  listingsLabel,
  pricePerListingLabel,
  storesLabel,
  upgradeNudge,
} from "@/features/billing/plan-pitch";
import { cn } from "@/lib/utils";
import { currentPlanOf, hasLiveSubscription, priceOf, type BillingData } from "./billing-data";
import { planCardState } from "./plan-card-state";
import { PlanBuyButton } from "./plan-checkout";

type ChoosePlan = (plan: BillingPlan) => void;

/** The plan the page points at: the next one up, the account's own, or the one that fits. */
export function highlightedPlanId(data: BillingData): BillingPlanId {
  const current = currentPlanOf(data);
  if (current === null) return recommendedPlan(data.usage).id;
  const nudge = hasLiveSubscription(data) ? upgradeNudge(current, data.usage) : null;
  return nudge === null ? current.id : nudge.plan.id;
}

/** What every plan has: said once, so the cards only differ in size and price. */
const EVERY_PLAN = [
  "Catálogo de fornecedores",
  "Pedidos e financeiro",
  "Relatórios",
  "Suporte",
  "Nada sai do ar ao passar do limite",
] as const;

function EveryPlanLine() {
  return (
    <ul aria-label="Em todos os planos" className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
      {EVERY_PLAN.map((item) => (
        <li key={item} className="flex items-center gap-1.5 text-muted-foreground">
          <Icon
            icon={CheckIcon}
            weight="bold"
            className="size-4 text-brand-text"
            aria-hidden="true"
          />
          {item}
        </li>
      ))}
    </ul>
  );
}

function CardPrice({ priceCents, listings }: { priceCents: number | undefined; listings: number }) {
  if (priceCents === undefined) {
    return <p className="font-heading text-2xl font-semibold text-muted-foreground">Em breve</p>;
  }
  const { reais, cents } = priceParts(priceCents);
  return (
    <div className="space-y-1">
      <p>
        <span className="sr-only">{formatCents(priceCents)} por mês</span>
        <span aria-hidden="true" className="flex items-baseline gap-0.5 whitespace-nowrap">
          <span className="text-sm font-medium text-muted-foreground">R$</span>
          <span className="font-heading text-4xl font-semibold tracking-tight tabular-nums">
            {reais}
          </span>
          {cents === null ? null : <span className="text-lg font-semibold">{cents}</span>}
          <span className="ml-1 text-sm text-muted-foreground">/mês</span>
        </span>
      </p>
      <p className="text-sm text-muted-foreground">
        {pricePerListingLabel(priceCents, listings)} por anúncio
      </p>
    </div>
  );
}

function CardLimits({ plan }: { plan: BillingPlan }) {
  return (
    <ul className="space-y-2 text-subhead">
      <li>
        <span className="font-semibold">{storesLabel(plan.stores)}</span> para conectar
      </li>
      <li>
        <span className="font-semibold">{listingsLabel(plan.listings)}</span> no ar
      </li>
      {plan.prioritySupport ? (
        <li className="flex items-center gap-1.5">
          <Icon
            icon={HeadphonesRoundSoundIcon}
            className="size-4 text-brand-text"
            aria-hidden="true"
          />
          Resposta do suporte em até 8 horas
        </li>
      ) : null}
    </ul>
  );
}

function StatusLine({ children }: { children: string }) {
  return (
    <p className="flex h-11 items-center justify-center gap-2 rounded-xl bg-muted text-subhead font-medium">
      <Icon icon={CheckIcon} weight="bold" className="size-4 text-brand-text" aria-hidden="true" />
      {children}
    </p>
  );
}

/** The card's foot: buy (green only on the highlighted plan), in use, scheduled, or nothing. */
function CardAction({
  data,
  plan,
  highlighted,
  onChoose,
}: {
  data: BillingData;
  plan: BillingPlan;
  highlighted: boolean;
  onChoose: ChoosePlan;
}) {
  const state = planCardState(plan, data, currentPlanOf(data)?.id === plan.id);
  if (state.kind === "loja_pronta") {
    return <StatusLine>Incluído na Loja Pronta</StatusLine>;
  }

  if (state.kind === "in_use") return <StatusLine>Plano em uso</StatusLine>;
  if (state.kind === "starts") return <StatusLine>{`Começa em ${state.on}`}</StatusLine>;
  if (state.kind !== "button") return null;
  return (
    <div className="[&>*]:w-full [&_button]:w-full">
      <PlanBuyButton
        data={data}
        plan={plan}
        variant={highlighted ? "default" : "secondary"}
        onChoose={onChoose}
      />
    </div>
  );
}

function CardBadge({ data, plan }: { data: BillingData; plan: BillingPlan }) {
  const current = currentPlanOf(data);
  if (current?.id === plan.id) return <Badge variant="secondary">Seu plano</Badge>;
  if (highlightedPlanId(data) === plan.id) return <Badge>Indicado para você</Badge>;
  return null;
}

function PlanCard({
  data,
  plan,
  highlighted,
  onChoose,
}: {
  data: BillingData;
  plan: BillingPlan;
  highlighted: boolean;
  onChoose: ChoosePlan;
}) {
  const current = currentPlanOf(data);
  const warning =
    current === null || current.id === plan.id ? null : overLimitWarning(plan, data.usage);
  return (
    <li
      className={cn(
        "surface-card flex flex-col gap-5 rounded-3xl bg-card p-6",
        highlighted && "ring-2 ring-brand-strong",
      )}
    >
      <div className="flex min-h-6 flex-wrap items-center justify-between gap-2">
        <h3 className="font-heading text-lg font-semibold">{plan.name}</h3>
        <CardBadge data={data} plan={plan} />
      </div>
      <CardPrice
        priceCents={data.enabled ? priceOf(data, plan.id) : undefined}
        listings={plan.listings}
      />
      <CardLimits plan={plan} />
      {warning === null ? null : <p className="rounded-xl bg-muted p-3 text-sm">{warning}</p>}
      <div className="mt-auto">
        <CardAction data={data} plan={plan} highlighted={highlighted} onChoose={onChoose} />
      </div>
    </li>
  );
}

const TRUST_ITEMS: readonly { icon: IconData; text: string }[] = [
  { icon: LockIcon, text: "Pagamento seguro pelo Asaas" },
  { icon: Wallet2Icon, text: "Pix ou cartão, todo mês" },
  { icon: ShieldCheckIcon, text: "Sem fidelidade: cancele quando quiser" },
];

function TrustRow() {
  return (
    <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground">
      {TRUST_ITEMS.map((item) => (
        <li key={item.text} className="flex items-center gap-2">
          <Icon icon={item.icon} className="size-4 shrink-0" aria-hidden="true" />
          {item.text}
        </li>
      ))}
    </ul>
  );
}

/** Before billing starts, or under a courtesy, the plans are shown but not bought here. */
function PlansNote({ data }: { data: BillingData }) {
  if (data.courtesy !== null) {
    return (
      <p className="text-sm text-muted-foreground">
        Seu plano é uma cortesia. Para mudar,{" "}
        <Link to="/suporte/novo" className="font-medium text-foreground underline">
          fale com o suporte
        </Link>
        .
      </p>
    );
  }
  if (!data.enabled) {
    return <p className="text-sm text-muted-foreground">Disponível quando a cobrança começar</p>;
  }
  return null;
}

/**
 * The six plans side by side, each with its price, its limits and its own button. Only the plan
 * the page points at is green, so there is one clear next step; what every plan has is said once.
 */
export function PlanPicker({
  data,
  quiet,
  onChoose,
}: {
  data: BillingData;
  /** The status card above already holds the main action: every card button stays gray. */
  quiet: boolean;
  onChoose: ChoosePlan;
}) {
  const highlighted = highlightedPlanId(data);
  return (
    <section
      id="planos"
      aria-labelledby="plan-picker-title"
      className="motion-rise scroll-mt-24 space-y-5 [--enter-delay:100ms]"
    >
      <div className="space-y-3">
        <div className="space-y-1">
          <h2 id="plan-picker-title" className="section-title text-xl">
            Planos
          </h2>
          <p className="page-description">
            Cada plano libera mais lojas e anúncios. Ao subir, você paga só a diferença.
          </p>
        </div>
        <EveryPlanLine />
        <PlansNote data={data} />
      </div>
      <ul
        aria-label="Planos"
        className="motion-grid grid gap-4 [--enter-delay:180ms] sm:grid-cols-2 xl:grid-cols-3"
      >
        {data.plans.map((plan) => (
          <PlanCard
            key={plan.id}
            data={data}
            plan={plan}
            highlighted={!quiet && plan.id === highlighted}
            onChoose={onChoose}
          />
        ))}
      </ul>
      <TrustRow />
    </section>
  );
}
