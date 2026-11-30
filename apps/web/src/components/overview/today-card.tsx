import { AltArrowRightIcon, CheckIcon } from "@/components/icons/solar";
import { Skeleton } from "@/components/ui/skeleton";
import { todayView } from "@/features/overview/today-view";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Icon } from "@/components/icons/icon";
import { MeiTip } from "@/components/onboarding/mei-tip";
import {
  buildAttentionItems,
  type AttentionItem,
  type StoreState,
} from "@/components/reports/attention-items";
import { billingNoticeQueryOptions } from "@/features/billing/billing.queries";
import { attentionCountsQueryOptions } from "@/features/navigation/navigation.queries";
import { cn } from "@/lib/utils";

const TONE_CLASSES: Record<AttentionItem["tone"], string> = {
  danger: "bg-destructive/10 text-destructive",
  review: "bg-amber-500/12 text-amber-700 dark:text-amber-300",
  info: "bg-muted text-muted-foreground",
};

function TaskRow({ item }: { item: AttentionItem }) {
  return (
    <Link
      to={item.to}
      {...(item.search === undefined ? {} : { search: item.search })}
      className="flex min-h-14 items-center gap-3 rounded-2xl px-3 py-2.5 outline-none transition-colors duration-100 hover:bg-muted/70 focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <span
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-xl",
          TONE_CLASSES[item.tone],
        )}
      >
        <Icon icon={item.icon} className="size-[18px]" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{item.title}</span>
        <span className="line-clamp-2 text-footnote text-muted-foreground">{item.description}</span>
      </span>
      <Icon
        icon={AltArrowRightIcon}
        className="overview-nudge size-4 shrink-0 text-muted-foreground/70"
        aria-hidden="true"
      />
    </Link>
  );
}

function AllClear() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 pt-6 pb-8 text-center">
      <span className="flex size-11 items-center justify-center rounded-full bg-brand/12 text-brand-text">
        <Icon icon={CheckIcon} className="size-5" aria-hidden="true" />
      </span>
      <p className="text-sm font-medium">Tudo em dia</p>
      <p className="max-w-64 text-footnote text-muted-foreground">
        Nenhum pedido, pergunta ou loja esperando por você.
      </p>
    </div>
  );
}

function TodaySkeleton() {
  return (
    <output className="grid gap-3 px-5 pt-4 pb-5 sm:px-6" aria-label="Carregando o que fazer hoje">
      {["a", "b"].map((key) => (
        <div key={key} className="flex items-center gap-3">
          <Skeleton className="size-9 shrink-0 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        </div>
      ))}
    </output>
  );
}

function useTodayItems(stores: readonly StoreState[]): {
  items: AttentionItem[];
  pending: boolean;
} {
  const counts = useQuery(attentionCountsQueryOptions());
  const notice = useQuery(billingNoticeQueryOptions());
  const items = buildAttentionItems(
    {
      failedListings: counts.data?.failedListings ?? 0,
      unreadSupportReplies: counts.data?.unreadSupportReplies ?? 0,
      pendingReviews: counts.data?.pendingReviews ?? 0,
      ordersToForward: counts.data?.ordersToForward ?? 0,
      supplierPaymentsDue: counts.data?.supplierPaymentsDue ?? 0,
    },
    stores,
    notice.data,
  );
  return { items, pending: counts.isPending };
}

function countLabel(count: number): string {
  return count === 1 ? "1 item" : `${count} itens`;
}

/** What only the reseller can solve, most urgent first; each row opens where it is solved. */
export function TodayCard({
  stores,
  showMeiTip,
  duringSetup = false,
}: {
  stores: readonly StoreState[];
  showMeiTip: boolean;
  duringSetup?: boolean;
}) {
  const today = useTodayItems(stores);
  const items = duringSetup ? today.items.filter((item) => item.tone === "danger") : today.items;
  const view = todayView(today.pending, items.length);
  if (duringSetup && view !== "list") {
    return null;
  }

  return (
    <section
      aria-labelledby="today-title"
      className="surface-card flex flex-col rounded-3xl bg-card"
    >
      <div className="flex items-baseline justify-between gap-3 px-5 pt-5 sm:px-6">
        <h2 id="today-title" className="text-subhead font-semibold tracking-tight">
          Para hoje
        </h2>
        {items.length === 0 ? null : (
          <span className="text-footnote text-muted-foreground tabular-nums">
            {countLabel(items.length)}
          </span>
        )}
      </div>
      {view === "loading" ? <TodaySkeleton /> : null}
      {view === "clear" ? <AllClear /> : null}
      {view === "list" ? (
        <ul className="grid gap-0.5 px-2 pt-3 pb-2 sm:px-3">
          {items.map((item) => (
            <li key={item.key}>
              <TaskRow item={item} />
            </li>
          ))}
        </ul>
      ) : null}
      {showMeiTip ? <MeiTip showProfileLink className="mx-5 mt-auto mb-5 sm:mx-6" /> : null}
    </section>
  );
}
