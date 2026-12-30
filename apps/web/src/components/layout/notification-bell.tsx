import {
  BellBingIcon,
  BillIcon,
  CartLarge2Icon,
  ChatSquareQuestionMarkIcon,
  CheckCircleIcon,
  ClockCircleIcon,
  DangerCircleIcon,
  DocumentTextIcon,
  LayersIcon,
  LinkBrokenMinimalisticIcon,
  QuestionCircleIcon,
  StarIcon,
  TagPriceIcon,
  UndoLeftIcon,
  VolumeCrossIcon,
  VolumeLoudIcon,
} from "@/components/icons/solar";
import { Icon, type IconData } from "@/components/icons/icon";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { splitHref } from "@/lib/split-href";
import { cn } from "@/lib/utils";
import { Popover, Tabs } from "radix-ui";
import { useState } from "react";
import { toast } from "sonner";
import { ProductVisual } from "@/components/catalog/product-visual";
import { SmartDate } from "@/components/data/smart-date";
import type {
  AppNotification,
  NotificationKind,
} from "@/features/notifications/notification-presenter";
import {
  clearNotificationsFn,
  markNotificationsSeenFn,
} from "@/features/notifications/notifications.functions";
import { notificationsQueryOptions } from "@/features/notifications/notifications.queries";
import { errorMessage } from "@/lib/errors";
import { useNotificationSound } from "@/features/notifications/notification-sound-preference";
import {
  belongsToTab,
  NOTIFICATION_TABS,
  type NotificationTab,
} from "@/features/notifications/notification-tabs";
import { useNotificationChime } from "@/features/notifications/use-notification-chime";
import { Hint } from "@/components/ui/hint";
import { Button } from "@/components/ui/button";
import { ACTION_ICONS } from "@/components/icons/action-icons";
import { badgeCount } from "@/lib/badge-count";

/** Problems that wait for the reseller, in the warning tone of `ToneStatus`. */
const WARNING_TINT = "bg-amber-500/15 text-amber-700 dark:text-amber-400";

const KIND_STYLES: Record<NotificationKind, { icon: IconData; className: string }> = {
  sale: { icon: CartLarge2Icon, className: "bg-brand/15 text-brand-text" },
  listing_error: {
    icon: DangerCircleIcon,
    className: "bg-red-500/15 text-red-600 dark:text-red-400",
  },
  store_problem: {
    icon: LinkBrokenMinimalisticIcon,
    className: WARNING_TINT,
  },
  store_pickup_address: {
    icon: LinkBrokenMinimalisticIcon,
    className: WARNING_TINT,
  },
  stock_shortage: {
    icon: LayersIcon,
    className: WARNING_TINT,
  },
  shipment_cancelled: {
    icon: LayersIcon,
    className: WARNING_TINT,
  },
  shipment_late: {
    icon: ClockCircleIcon,
    className: WARNING_TINT,
  },
  listing_unavailable: {
    icon: LayersIcon,
    className: WARNING_TINT,
  },
  listing_loss: {
    icon: LayersIcon,
    className: WARNING_TINT,
  },
  marketplace_fee_raised: { icon: LayersIcon, className: WARNING_TINT },
  support_reply: {
    icon: ChatSquareQuestionMarkIcon,
    className: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  },
  // Someone answered, like support: the same tint, so replies read as one family.
  order_message: {
    icon: ChatSquareQuestionMarkIcon,
    className: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  },
  supplier_conversation: {
    icon: ChatSquareQuestionMarkIcon,
    className: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  },
  review_pending: {
    icon: StarIcon,
    className: WARNING_TINT,
  },
  invoice_stopped: {
    icon: DocumentTextIcon,
    className: "bg-red-500/15 text-red-600 dark:text-red-400",
  },
  marketplace_claim: {
    icon: TagPriceIcon,
    className: "bg-red-500/15 text-red-600 dark:text-red-400",
  },
  // A buyer waits for an answer: the reply family tint, with its own mark.
  buyer_question: {
    icon: QuestionCircleIcon,
    className: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  },
  // Order news, like a sale: the brand tint.
  invoice_issued: { icon: DocumentTextIcon, className: "bg-brand/15 text-brand-text" },
  order_delivered: { icon: CheckCircleIcon, className: "bg-brand/15 text-brand-text" },
  sale_undone: { icon: UndoLeftIcon, className: WARNING_TINT },
  parcel_late_cancelled: { icon: ClockCircleIcon, className: WARNING_TINT },
  cancel_requested: {
    icon: DangerCircleIcon,
    className: "bg-red-500/15 text-red-600 dark:text-red-400",
  },
  cancel_refused: { icon: CheckCircleIcon, className: "bg-brand/15 text-brand-text" },
  supplier_payment_due: { icon: BillIcon, className: WARNING_TINT },
  // Listed under "Problemas" (Guilherme, 03/12/2026): the same warning tint as its neighbours.
  setup_reminder: { icon: BellBingIcon, className: WARNING_TINT },
};

/** A sale shows what it sold, with the sale's own icon as a badge; everything else, its icon. */
function NotificationMark({ notification }: { notification: AppNotification }) {
  const style = KIND_STYLES[notification.kind];
  if (!notification.product) {
    return (
      <span
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-full",
          style.className,
        )}
      >
        <Icon icon={style.icon} className="size-4" aria-hidden="true" />
      </span>
    );
  }
  return (
    <span className="relative size-9 shrink-0">
      <span className="block size-full overflow-hidden rounded-xl">
        <ProductVisual
          imageUrl={notification.product.imageUrl}
          title={notification.product.title}
          categoryName={notification.product.categoryName}
          compact
          reserveCorner
          className="size-full"
        />
      </span>
      <span
        className={cn(
          "absolute -right-1.5 -bottom-1.5 flex size-4 items-center justify-center rounded-full ring-2 ring-popover",
          style.className,
        )}
      >
        <Icon icon={style.icon} className="size-2.5" weight="bold" aria-hidden="true" />
      </span>
    </span>
  );
}

function NotificationRow({
  notification,
  isNew,
  onNavigate,
}: {
  notification: AppNotification;
  isNew: boolean;
  onNavigate: () => void;
}) {
  return (
    <li>
      <Link
        {...splitHref(notification.href)}
        onClick={onNavigate}
        className="flex gap-3 rounded-xl p-3 transition-[background-color,box-shadow] duration-100 outline-none hover:row-lift focus-visible:row-lift"
      >
        <NotificationMark notification={notification} />
        <span className="min-w-0 flex-1">
          <span className="flex items-start justify-between gap-2">
            <span className="line-clamp-2 text-sm font-medium wrap-anywhere">
              {notification.title}
            </span>
            {isNew ? (
              <>
                <span
                  className="mt-1.5 size-2 shrink-0 rounded-full bg-brand-mark"
                  aria-hidden="true"
                />
                <span className="sr-only">Novo</span>
              </>
            ) : null}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {notification.detail}
          </span>
          <SmartDate date={notification.at} className="text-xs text-muted-foreground" />
        </span>
      </Link>
    </li>
  );
}

function useMarkSeen() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => markNotificationsSeenFn(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["notifications"] }),
  });
}

function useClearNotifications() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => clearNotificationsFn(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["notifications"] }),
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
}

function SoundToggle() {
  const { soundOn, setSoundOn } = useNotificationSound();
  const SpeakerIcon = soundOn ? VolumeLoudIcon : VolumeCrossIcon;
  return (
    <Hint label={soundOn ? "Som ligado" : "Som desligado"}>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-pressed={soundOn}
        aria-label="Som das notificações"
        onClick={() => setSoundOn(!soundOn)}
      >
        <Icon icon={SpeakerIcon} className="size-4" aria-hidden="true" />
      </Button>
    </Hint>
  );
}

function PanelHeader({ canClear, title }: { canClear: boolean; title: string }) {
  const clear = useClearNotifications();
  return (
    <div className="flex items-center justify-between gap-2 px-3 pt-2 pb-1">
      <p className="text-sm font-semibold">{title}</p>
      <div className="-mr-1.5 flex items-center gap-1">
        <SoundToggle />
        {canClear ? (
          <Button
            variant="ghost"
            size="xs"
            onClick={() => clear.mutate()}
            disabled={clear.isPending}
          >
            Limpar tudo
          </Button>
        ) : null}
      </div>
    </div>
  );
}

// Each tab wears the icon its notifications already use in the list.
const TAB_ICONS: Record<NotificationTab, IconData> = {
  all: BellBingIcon,
  sales: KIND_STYLES.sale.icon,
  problems: KIND_STYLES.listing_error.icon,
  messages: KIND_STYLES.support_reply.icon,
};

const EVERYTHING_EMPTY =
  "Nada novo por aqui. Vendas, erros de publicação e respostas do suporte aparecem nesta lista.";

function TabTrigger({
  value,
  label,
  hasNew,
}: {
  value: NotificationTab;
  label: string;
  hasNew: boolean;
}) {
  const TabIcon = TAB_ICONS[value];
  return (
    <Tabs.Trigger
      value={value}
      className="relative flex flex-col items-center gap-1 rounded-lg pt-2 pb-2.5 text-xs font-medium text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=active]:text-foreground"
    >
      <Icon icon={TabIcon} className="size-5" aria-hidden="true" />
      {label}
      {hasNew ? (
        <>
          <span
            className="absolute top-1.5 left-[calc(50%+0.5rem)] size-2 rounded-full bg-brand-mark ring-2 ring-popover"
            aria-hidden="true"
          />
          <span className="sr-only">, com novidades</span>
        </>
      ) : null}
    </Tabs.Trigger>
  );
}

function NotificationList({
  items,
  empty,
  isNew,
  onNavigate,
}: {
  items: AppNotification[];
  empty: string;
  isNew: (notification: AppNotification) => boolean;
  onNavigate: () => void;
}) {
  if (items.length === 0) {
    return <p className="px-3 py-8 text-center text-sm text-muted-foreground">{empty}</p>;
  }
  return (
    <ul className="max-h-[min(28rem,60svh)] overflow-y-auto">
      {items.map((notification) => (
        <NotificationRow
          key={notification.id}
          notification={notification}
          isNew={isNew(notification)}
          onNavigate={onNavigate}
        />
      ))}
    </ul>
  );
}

function isNotificationTab(value: string): value is NotificationTab {
  return NOTIFICATION_TABS.some((candidate) => candidate.value === value);
}

function NotificationTabs({
  tab,
  onTabChange,
  items,
  isNew,
  onNavigate,
}: {
  tab: NotificationTab;
  onTabChange: (tab: NotificationTab) => void;
  items: AppNotification[];
  isNew: (notification: AppNotification) => boolean;
  onNavigate: () => void;
}) {
  const tabIndex = NOTIFICATION_TABS.findIndex((candidate) => candidate.value === tab);
  return (
    <Tabs.Root
      value={tab}
      onValueChange={(next) => {
        if (isNotificationTab(next)) {
          onTabChange(next);
        }
      }}
    >
      <Tabs.List
        aria-label="Tipos de notificação"
        className="relative mx-1 mb-1.5 grid grid-cols-4 border-b border-border"
      >
        {NOTIFICATION_TABS.map((candidate) => (
          <TabTrigger
            key={candidate.value}
            value={candidate.value}
            label={candidate.label}
            hasNew={
              candidate.value !== "all" &&
              items.some((item) => belongsToTab(item, candidate.value) && isNew(item))
            }
          />
        ))}
        <span
          className="absolute -bottom-px left-0 h-0.5 w-1/4 rounded-full bg-brand transition-transform duration-(--disclosure-close-duration) ease-drawer motion-reduce:transition-none"
          style={{ transform: `translateX(${tabIndex * 100}%)` }}
          aria-hidden="true"
        />
      </Tabs.List>
      {NOTIFICATION_TABS.map((candidate) => (
        <Tabs.Content key={candidate.value} value={candidate.value} className="outline-none">
          <NotificationList
            items={items.filter((item) => belongsToTab(item, candidate.value))}
            empty={candidate.empty ?? EVERYTHING_EMPTY}
            isNew={isNew}
            onNavigate={onNavigate}
          />
        </Tabs.Content>
      ))}
    </Tabs.Root>
  );
}

const NotificationsIcon = ACTION_ICONS.notifications.icon;

const PANEL_TITLE = "Notificações";

/** `arrivals` counts new notifications since the page opened: each one swings the bell again. */
function BellTrigger({ unread, arrivals }: { unread: number; arrivals: number }) {
  const hasArrived = arrivals > 0;
  const unreadSuffix = unread === 1 ? "nova" : "novas";
  return (
    <Hint label={ACTION_ICONS.notifications.hint} openOnTap={false}>
      <Popover.Trigger
        aria-label={
          unread > 0 ? `${PANEL_TITLE}: ${badgeCount(unread)} ${unreadSuffix}` : PANEL_TITLE
        }
        className="notification-bell-trigger relative flex size-11 shrink-0 items-center justify-center rounded-xl bg-card text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-ring"
      >
        <span key={`bell-${arrivals}`} className={cn("flex", hasArrived && "bell-swing")}>
          <Icon icon={NotificationsIcon} className="size-[1.125rem]" aria-hidden="true" />
        </span>
        {unread > 0 ? (
          <span
            key={`count-${arrivals}`}
            className={cn(
              hasArrived && "bell-count-pop",
              "absolute -end-1 -top-1 flex h-[1.125rem] min-w-[1.125rem] items-center justify-center rounded-full bg-brand px-1 text-[0.6875rem] leading-none font-semibold text-primary-foreground tabular-nums ring-2 ring-background",
            )}
          >
            {badgeCount(unread)}
          </span>
        ) : null}
      </Popover.Trigger>
    </Hint>
  );
}

/** Bell with the unread count; opening it lists recent events and marks them as seen. */
export function NotificationBell() {
  const query = useQuery(notificationsQueryOptions());
  const markSeen = useMarkSeen();
  const arrivals = useNotificationChime(query.data?.items);
  const [open, setOpen] = useState(false);
  // The tab stays where the reseller left it the next time the panel opens.
  const [tab, setTab] = useState<NotificationTab>("all");
  // What was unread when the panel opened stays highlighted while it is open.
  const [seenBefore, setSeenBefore] = useState<Date | null>(null);
  const unread = query.data?.unread ?? 0;
  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      setSeenBefore(query.data?.seenAt ?? null);
      if (unread > 0) {
        markSeen.mutate();
      }
    }
  }
  const items = query.data?.items ?? [];
  return (
    <Popover.Root open={open} onOpenChange={handleOpenChange}>
      <BellTrigger unread={unread} arrivals={arrivals} />
      <Popover.Portal>
        <Popover.Content
          data-dashboard-popup
          align="end"
          aria-label={PANEL_TITLE}
          sideOffset={10}
          tabIndex={-1}
          // Focus lands on the panel, not on its first button: the sound toggle's hint would
          // open on focus and take the first Escape, leaving the panel open.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            if (event.currentTarget instanceof HTMLElement) {
              event.currentTarget.focus();
            }
          }}
          className="z-50 w-[min(24rem,calc(100vw-2rem))] origin-(--radix-popover-content-transform-origin) rounded-2xl bg-popover p-2 text-popover-foreground shadow-xl shadow-black/15 ring-1 ring-border outline-none data-[side=bottom]:data-[state=open]:slide-in-from-top-2 data-[side=bottom]:data-[state=closed]:slide-out-to-top-2 data-[side=top]:data-[state=open]:slide-in-from-bottom-2 data-[side=top]:data-[state=closed]:slide-out-to-bottom-2 motion-safe:data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:duration-[230ms] data-[state=closed]:pointer-events-none motion-safe:data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-[160ms]"
        >
          <PanelHeader canClear={items.length > 0} title={PANEL_TITLE} />
          <NotificationTabs
            tab={tab}
            onTabChange={setTab}
            items={items}
            isNew={(notification) =>
              seenBefore === null || new Date(notification.at) > new Date(seenBefore)
            }
            onNavigate={() => setOpen(false)}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
