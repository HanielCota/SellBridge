import {
  Buildings2Icon,
  DangerCircleIcon,
  DangerTriangleIcon,
  PlugIcon,
} from "@/components/icons/solar";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { formatCents } from "@sellbridge/shared/money";
import { storeHealth } from "@sellbridge/shared/store-attention";
import { Icon } from "@/components/icons/icon";
import { TERM_HINTS } from "@/components/icons/action-icons";
import { HintedText } from "@/components/ui/hint";
import {
  isIdleStore,
  problemMessage,
  trimMessage,
  type StoreWithActivity,
} from "@/features/stores/store-card-state";
import { cn } from "@/lib/utils";
import { ReconnectAction } from "./store-reconnect-action";

/** The supplier a shop sells, as its card names it. */
export interface StoreSupplierLabel {
  name: string;
  active: boolean;
}

const COUNT = new Intl.NumberFormat("pt-BR");

const COMPACT_MONEY = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  maximumFractionDigits: 0,
});

const SUPPLIER_LIST_FORMAT = new Intl.ListFormat("pt-BR", { style: "long", type: "conjunction" });

type StoreProblemStatus = Exclude<StoreWithActivity["status"], "connected">;

/** An error is red, an access to renew warns, and a store left on purpose stays quiet. */
const STOPPED_TONES: Readonly<Record<StoreProblemStatus, { panel: string; icon: string }>> = {
  error: { panel: "bg-destructive/[0.07]", icon: "text-destructive" },
  expired: { panel: "bg-amber-500/[0.09]", icon: "text-amber-700 dark:text-amber-400" },
  disconnected: { panel: "bg-muted/60", icon: "text-muted-foreground" },
};

/** A store that stopped syncing: what happened and the button that fixes it. */
function StoppedIssue({ store }: { store: StoreWithActivity }) {
  if (store.status === "connected") {
    return null;
  }
  const tone = STOPPED_TONES[store.status];
  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-2xl p-3.5 sm:flex-row sm:items-center",
        tone.panel,
      )}
    >
      <div className="flex min-w-0 flex-1 gap-3">
        <Icon
          icon={PlugIcon}
          className={cn("mt-0.5 size-[18px] shrink-0", tone.icon)}
          aria-hidden="true"
        />
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-medium break-words">
            {problemMessage(store.status, store.lastError)}
          </p>
          <p className="text-footnote text-muted-foreground">
            Pedidos, estoque e preço estão sem atualizar.
          </p>
        </div>
      </div>
      <ReconnectAction marketplace={store.marketplace} storeName={store.shopName} />
    </div>
  );
}

/** A connected store whose last refresh failed for a passing reason: it keeps being retried. */
function AttentionIssue({ store }: { store: StoreWithActivity }) {
  if (storeHealth(store) !== "attention") {
    return null;
  }
  return (
    <div className="flex gap-3 rounded-2xl bg-amber-500/[0.09] p-3.5">
      <Icon
        icon={DangerTriangleIcon}
        className="mt-0.5 size-[18px] shrink-0 text-amber-700 dark:text-amber-400"
        aria-hidden="true"
      />
      <div className="min-w-0 space-y-0.5">
        <p className="text-sm font-medium break-words">{trimMessage(store.lastError)}</p>
        <p className="text-footnote text-muted-foreground">
          O SellBridge tenta de novo sozinho. Os anúncios continuam vendendo.
        </p>
      </div>
    </div>
  );
}

/** What stands between the store and its next sale, if anything. */
export function StoreIssue({ store }: { store: StoreWithActivity }) {
  return (
    <>
      <StoppedIssue store={store} />
      <AttentionIssue store={store} />
    </>
  );
}

function Figure({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="min-w-0 px-2.5 py-3 first:pl-3.5 last:pr-3.5 sm:px-3 sm:first:pl-4 sm:last:pr-4">
      <dt className="truncate text-footnote text-muted-foreground">{label}</dt>
      <dd className="font-heading text-lg leading-tight font-semibold tracking-tight whitespace-nowrap tabular-nums sm:text-xl">
        {children}
      </dd>
    </div>
  );
}

/** The store's last 30 days in three figures, or what to do when it has nothing listed yet. */
export function StoreFigures({ store }: { store: StoreWithActivity }) {
  if (store.status !== "connected") {
    return null;
  }
  if (isIdleStore(store)) {
    return (
      <p className="rounded-2xl bg-muted/60 px-4 py-3.5 text-sm text-muted-foreground">
        Nada publicado ainda. Publique os produtos dos fornecedores desta loja para começar a
        vender.
      </p>
    );
  }
  const { activity } = store;
  return (
    <dl className="grid grid-cols-3 divide-x divide-border rounded-2xl bg-muted/60">
      <Figure
        label={
          <HintedText label={TERM_HINTS.storeListings} className="hinted-term">
            Publicações
          </HintedText>
        }
      >
        {COUNT.format(activity.liveListings)}
      </Figure>
      <Figure label="Vendas">{COUNT.format(activity.orders)}</Figure>
      <Figure label="Receita">
        <span aria-hidden="true">{COMPACT_MONEY.format(activity.revenueCents / 100)}</span>
        <span className="sr-only">{formatCents(activity.revenueCents)}</span>
      </Figure>
    </dl>
  );
}

function pausedLabel(count: number): string {
  return count === 1 ? "1 anúncio pausado" : `${COUNT.format(count)} anúncios pausados`;
}

function failedLabel(count: number): string {
  return count === 1 ? "1 publicação com erro" : `${COUNT.format(count)} publicações com erro`;
}

const ALERT_LINK =
  "inline-flex min-h-8 items-center gap-1.5 rounded-lg px-3 text-footnote font-medium outline-none underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50";

/** Listings that sell nothing until the reseller acts, each leading to where it is solved. */
export function ListingAlerts({ store }: { store: StoreWithActivity }) {
  const { pausedListings, failedListings } = store.activity;
  const showPaused = store.status === "connected" && pausedListings > 0;
  if (!showPaused && failedListings === 0) {
    return null;
  }
  return (
    <div className="flex flex-wrap gap-2">
      {showPaused ? (
        <Link
          to="/publicacoes"
          search={{ status: "paused" }}
          aria-label={`${store.shopName}: ${pausedLabel(pausedListings)} · reative em Publicações`}
          className={cn(ALERT_LINK, "bg-amber-500/12 text-amber-800 dark:text-amber-300")}
        >
          {pausedLabel(pausedListings)} · reative em Publicações
        </Link>
      ) : null}
      {failedListings > 0 ? (
        <Link
          to="/publicacoes"
          search={{ status: "error" }}
          aria-label={`${failedLabel(failedListings)} em ${store.shopName}`}
          className={cn(ALERT_LINK, "bg-destructive/10 text-destructive")}
        >
          {failedLabel(failedListings)}
        </Link>
      ) : null}
    </div>
  );
}

/** Who the shop sells; a shop with no supplier asks for one before it can publish again. */
export function StoreSuppliers({
  suppliers,
  onManageSuppliers,
}: {
  suppliers: readonly StoreSupplierLabel[];
  onManageSuppliers: () => void;
}) {
  if (suppliers.length === 0) {
    return (
      <button
        type="button"
        onClick={onManageSuppliers}
        className="flex w-full items-center gap-2.5 rounded-2xl bg-amber-500/[0.09] px-3.5 py-3 text-left text-sm font-medium text-amber-800 outline-none hover:bg-amber-500/14 focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-amber-300"
      >
        <Icon icon={DangerCircleIcon} className="size-[18px] shrink-0" aria-hidden="true" />
        Escolha o fornecedor desta loja
      </button>
    );
  }
  const names = suppliers.map((supplier) =>
    supplier.active ? supplier.name : `${supplier.name} (inativo)`,
  );
  return (
    <div className="flex min-w-0 items-center gap-2.5 text-sm">
      <Icon
        icon={Buildings2Icon}
        className="size-4 shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
      <p className="min-w-0 text-muted-foreground">
        Vende{" "}
        <span className="font-medium text-foreground">{SUPPLIER_LIST_FORMAT.format(names)}</span>
      </p>
    </div>
  );
}
