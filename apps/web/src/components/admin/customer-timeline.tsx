import type { AdminEvent } from "@sellbridge/database/repositories";
import { DotTimeline, DotTimelineItem } from "@/components/data/dot-timeline";
import { describeAdminEvent } from "@/features/admin/admin-actions";

interface TimelineItem {
  key: string;
  date: Date;
  label: string;
  by: string | null;
  tone: "admin" | "activity" | "origin";
}

const DOT_CLASSES: Record<TimelineItem["tone"], string> = {
  admin: "bg-sky-500",
  activity: "bg-emerald-500",
  origin: "bg-muted-foreground/50",
};

/** Items shown before the oldest ones are left to the full record. */
const VISIBLE_ITEMS = 6;

interface TimelineCustomer {
  createdAt: Date;
  lastSeenAt: Date | null;
}

/** When the customer last came in and when the account began, as timeline items. */
function accountMilestones(customer: TimelineCustomer): TimelineItem[] {
  const created: TimelineItem = {
    key: "created",
    date: customer.createdAt,
    label: "Criou a conta",
    by: null,
    tone: "origin",
  };
  if (customer.lastSeenAt === null) {
    return [created];
  }
  const lastSeen: TimelineItem = {
    key: "last-seen",
    date: customer.lastSeenAt,
    label: "Último acesso do cliente",
    by: null,
    tone: "activity",
  };
  return [lastSeen, created];
}

function timelineItems(
  customer: TimelineCustomer,
  events: readonly AdminEvent[],
  withMilestones: boolean,
): TimelineItem[] {
  const teamItems: TimelineItem[] = events.map((event) => ({
    key: event.id,
    date: event.createdAt,
    label: describeAdminEvent(event.action, event.details),
    by: event.adminName,
    tone: "admin",
  }));
  const items = withMilestones ? [...teamItems, ...accountMilestones(customer)] : teamItems;
  return items.toSorted((left, right) => right.date.getTime() - left.date.getTime());
}

/**
 * What happened to a customer's account, newest first: what each admin did to it and, unless
 * the page already shows those dates elsewhere, when the customer last came in and when it all
 * started.
 */
export function CustomerTimeline({
  customer,
  events,
  withMilestones = true,
}: {
  customer: TimelineCustomer;
  events: readonly AdminEvent[];
  withMilestones?: boolean;
}) {
  const items = timelineItems(customer, events, withMilestones).slice(0, VISIBLE_ITEMS);
  return (
    <DotTimeline>
      {items.map((item) => (
        <DotTimelineItem key={item.key} dotClassName={DOT_CLASSES[item.tone]} date={item.date}>
          <span className="block text-foreground">{item.label}</span>
          {item.by ? <span className="block text-muted-foreground">por {item.by}</span> : null}
        </DotTimelineItem>
      ))}
    </DotTimeline>
  );
}
