import { FREE_SALE_LIMIT, type BillingPlan } from "@sellbridge/shared/billing";
import { Link } from "@tanstack/react-router";
import { ArrowDownIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { billingNoticeCopy } from "@/features/billing/billing-notice";
import {
  listingsLabel,
  meterValueLabel,
  storesLabel,
  usageMeters,
} from "@/features/billing/plan-pitch";
import type { BillingData } from "./billing-data";
import { heroCopy, offerReason, type HeroBadge } from "./hero-copy";
import { heroState, type HeroState } from "./hero-state";
import { planCardState } from "./plan-card-state";
import { PlanBuyButton } from "./plan-checkout";
import { PayNowButton, SubscriptionManage } from "./subscription-manage";
import { UsageMeter } from "./usage-meter";

type ChoosePlan = (plan: BillingPlan) => void;

const BADGE_VARIANT = { brand: "default", muted: "secondary", danger: "destructive" } as const;

function HeroBadgeLine({ badge }: { badge: HeroBadge | null }) {
  if (badge === null) return null;
  return <Badge variant={BADGE_VARIANT[badge.tone]}>{badge.label}</Badge>;
}

/** The free sales, or the stores and listings against the plan. */
function HeroMeters({ data, state }: { data: BillingData; state: HeroState }) {
  // Without a plan the limits are zero: "0 de 0 lojas" says nothing, so show the usage alone.
  const limits = data.access.kind === "none" ? null : data.access.limits;
  return (
    <>
      {state.kind === "free" ? (
        <UsageMeter
          label="Vendas grátis usadas"
          value={`${state.salesUsed} de ${FREE_SALE_LIMIT}`}
          ratio={state.salesUsed / FREE_SALE_LIMIT}
        />
      ) : null}
      {usageMeters(data.usage, limits).map((meter) => (
        <UsageMeter
          key={meter.label}
          label={meter.label}
          value={meterValueLabel(meter)}
          ratio={meter.ratio}
        />
      ))}
    </>
  );
}

/** Points down to the plan cards, where the buying happens. */
function SeePlansLink({ label }: { label: string }) {
  return (
    <a href="#planos" className={buttonVariants({ variant: "secondary" })}>
      {label}
      <Icon
        icon={ArrowDownIcon}
        data-icon="inline-end"
        aria-hidden="true"
        className="motion-nudge-y"
      />
    </a>
  );
}

/**
 * True when the status card holds the page's one main action (pay, or keep a cancelled plan), so
 * the plan cards below stay quiet.
 */
export function heroLeads(data: BillingData): boolean {
  const state = heroState(data);
  if (state.kind === "pay") return true;
  if (state.kind !== "plan") return false;
  return planCardState(state.plan, data, true).kind === "button";
}

function HeroAction({
  data,
  state,
  onChoose,
}: {
  data: BillingData;
  state: HeroState;
  onChoose: ChoosePlan;
}) {
  if (state.kind === "pay") return <PayNowButton data={data} />;
  if (state.kind === "free" || state.kind === "transition" || state.kind === "choose") {
    return <SeePlansLink label="Ver os planos" />;
  }
  if (state.kind === "plan") {
    // A cancelled plan still running: one click keeps it. Null while it renews.
    return (
      <PlanBuyButton
        data={data}
        plan={state.plan}
        label={`Continuar no ${state.plan.name}`}
        onChoose={onChoose}
      />
    );
  }
  return null;
}

/** One more line the headline does not tell: why a bigger plan, or a courtesy ending soon. */
function HeroHint({ data, state }: { data: BillingData; state: HeroState }) {
  if (state.kind === "free" || state.kind === "transition" || state.kind === "choose") {
    return <p className="text-sm text-muted-foreground">{offerReason(state.offer, data.usage)}</p>;
  }
  if (state.kind === "plan" && state.nudge !== null) {
    const { plan, reason } = state.nudge;
    return (
      <p className="text-sm">
        <span className="font-semibold">{reason}</span> O {plan.name} libera{" "}
        {storesLabel(plan.stores)} e {listingsLabel(plan.listings)}.{" "}
        <a href="#planos" className="font-medium text-brand-text underline underline-offset-4">
          Ver o {plan.name}
        </a>
      </p>
    );
  }
  if (state.kind === "courtesy") {
    return <CourtesyHint data={data} />;
  }
  return null;
}

function CourtesyHint({ data }: { data: BillingData }) {
  if (data.notice?.kind === "courtesy_ending") {
    const copy = billingNoticeCopy(data.notice);
    return (
      <p className="text-sm">
        <span className="font-semibold">{copy.title}.</span> {copy.description}
      </p>
    );
  }
  return (
    <p className="text-sm text-muted-foreground">
      Para mudar de plano,{" "}
      <Link to="/suporte/novo" className="font-medium text-foreground underline">
        fale com o suporte
      </Link>
      .
    </p>
  );
}

/**
 * The top of the page, plain and short: where the account stands, the usage against the plan and
 * the one thing to do now. Buying a plan happens on the cards below.
 */
export function SubscriptionHero({
  data,
  askCancel,
  onChoose,
}: {
  data: BillingData;
  askCancel: boolean;
  onChoose: ChoosePlan;
}) {
  const state = heroState(data);
  const copy = heroCopy(state, data);
  return (
    <section
      aria-labelledby="subscription-hero-title"
      className="motion-rise surface-card grid grid-cols-[minmax(0,1fr)] gap-6 rounded-3xl bg-card p-6 sm:p-7 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:gap-10"
    >
      <div className="flex flex-col gap-3">
        <HeroBadgeLine badge={copy.badge} />
        <h2 id="subscription-hero-title" className="section-title text-2xl text-balance">
          {copy.title}
        </h2>
        {copy.lines.map((line) => (
          <p key={line} className="max-w-xl text-pretty text-muted-foreground">
            {line}
          </p>
        ))}
        <HeroHint data={data} state={state} />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <HeroAction data={data} state={state} onChoose={onChoose} />
          {data.enabled ? <SubscriptionManage data={data} askCancel={askCancel} /> : null}
        </div>
      </div>
      <div className="flex flex-col justify-center gap-5 rounded-2xl bg-muted/60 p-5">
        <p className="section-label">Seu uso agora</p>
        <HeroMeters data={data} state={state} />
      </div>
    </section>
  );
}
