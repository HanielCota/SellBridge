import { AltArrowRightIcon, ClockCircleIcon } from "@/components/icons/solar";
import type { ProfileKind } from "@sellbridge/shared/profile-kind";
import { supportTopicsFor, type SupportTopic } from "@sellbridge/shared/support-topics";
import { AUTO_CLOSE_AFTER_DAYS } from "@sellbridge/shared/ticket-rules";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Icon } from "@/components/icons/icon";
import { PageHeader } from "@/components/layout/page-header";
import { topicIcon } from "@/components/support/new-ticket/choice-steps";
import { SupportAreaTabs, type SupportArea } from "@/components/supplier-support/support-area-tabs";
import { outOfHoursNotice, shortSupportHoursText } from "@/features/support/response-time";
import { useNow } from "@/hooks/use-now";
import { cn } from "@/lib/utils";

/**
 * Every Suporte list page: the title, the two inboxes (SellBridge, Fornecedores/Revendedores),
 * then the list. The SellBridge inbox adds a side column with the service facts and the topics to
 * open a ticket about; on phones it follows the list.
 */
export function SupportLayout({
  area,
  kind,
  children,
}: {
  area: SupportArea;
  kind: ProfileKind;
  children: ReactNode;
}) {
  return (
    <>
      <PageHeader title="Suporte" />
      <SupportAreaTabs current={area} kind={kind} />
      {area === "platform" ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
          <div className="min-w-0 space-y-4">{children}</div>
          <aside
            aria-label="Sobre o atendimento"
            className="motion-grid grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 [--enter-delay:120ms]"
          >
            <ServiceCard />
            <TopicsCard kind={kind} />
          </aside>
        </div>
      ) : (
        <div className="space-y-4">{children}</div>
      )}
    </>
  );
}

const ASIDE_CARD = "surface-card rounded-3xl bg-card p-5";

/** Whether the team is there now, the hours, and when a ticket with no reply closes itself. */
function ServiceCard() {
  const now = useNow();
  const isOpen = outOfHoursNotice(now) === null;
  return (
    <section aria-labelledby="support-service-title" className={cn(ASIDE_CARD, "space-y-3")}>
      <div className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className={cn("size-2 shrink-0 rounded-full", isOpen ? "bg-brand" : "bg-amber-500")}
        />
        <h2 id="support-service-title" className="text-subhead font-semibold">
          {isOpen ? "Atendimento aberto agora" : "Atendimento fechado agora"}
        </h2>
      </div>
      <p className="text-sm text-muted-foreground">{shortSupportHoursText(now)}</p>
      <p className="flex gap-2 text-sm text-muted-foreground">
        <Icon icon={ClockCircleIcon} className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        Chamado respondido fica aberto por {AUTO_CLOSE_AFTER_DAYS} dias esperando você.
      </p>
    </section>
  );
}

function TopicLink({ kind, topic }: { kind: ProfileKind; topic: SupportTopic }) {
  return (
    <li>
      <Link
        to="/suporte/novo"
        search={{ categoria: topic.category }}
        className="-mx-2 flex min-h-11 items-center gap-3 rounded-xl px-2 py-2 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-[0.625rem] bg-muted">
          <Icon
            icon={topicIcon(kind, topic.category)}
            className="size-[1.125rem]"
            aria-hidden="true"
          />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{topic.label}</span>
          <span className="block truncate text-xs text-muted-foreground">{topic.legend}</span>
        </span>
        <Icon
          icon={AltArrowRightIcon}
          className="size-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
      </Link>
    </li>
  );
}

/** One line per topic: each opens a new ticket with its topic already chosen. */
function TopicsCard({ kind }: { kind: ProfileKind }) {
  return (
    <section aria-labelledby="help-topics-title" className={cn(ASIDE_CARD, "space-y-2")}>
      <h2 id="help-topics-title" className="text-subhead font-semibold">
        Como podemos ajudar?
      </h2>
      <ul className="space-y-0.5">
        {supportTopicsFor(kind).map((topic) => (
          <TopicLink key={topic.category} kind={kind} topic={topic} />
        ))}
      </ul>
    </section>
  );
}
