import { EyeIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import {
  CONVERSATION_STATUS_LABELS,
  SUPPLIER_CONVERSATION_TOPIC_LABELS,
} from "@sellbridge/shared/supplier-conversation-topics";
import { ticketCode } from "@sellbridge/shared/ticket-rules";
import { useQuery } from "@tanstack/react-query";
import { SmartDate } from "@/components/data/smart-date";
import { ErrorState } from "@/components/feedback/error-state";
import { AdminPage, AdminPanel } from "@/components/admin-console";
import { TicketStateStatus } from "@/components/admin-tickets/ticket-statuses";
import { TEAM_CONVERSATION } from "@/components/supplier-support/conversation-perspective";
import { TicketThread } from "@/components/support/ticket-thread";
import { Skeleton } from "@/components/ui/skeleton";
import type { ConversationView } from "@/features/supplier-support/conversation-thread";
import { staffConversationQueryOptions } from "@/features/supplier-support/supplier-support.queries";
import { errorMessage } from "@/lib/errors";

/** The panel's one line: the team only watches; the supplier answers. */
function ReadOnlyNotice() {
  return (
    <span className="inline-flex items-start gap-2">
      <Icon icon={EyeIcon} className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>
        <span className="font-medium text-foreground">Conversa entre revendedor e fornecedor.</span>{" "}
        A equipe acompanha para evitar negociações fora do SellBridge. Quem responde é o fornecedor.
      </span>
    </span>
  );
}

function ConversationLine({ view }: { view: ConversationView }) {
  const { conversation } = view;
  const topic =
    conversation.topic === null ? null : SUPPLIER_CONVERSATION_TOPIC_LABELS[conversation.topic];
  const orders = view.orders.map((order) => `Pedido #${order.externalOrderId}`);
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <TicketStateStatus
        status={conversation.status}
        labels={CONVERSATION_STATUS_LABELS.reseller}
      />
      <span>
        <span className="font-mono">#{ticketCode(conversation.id)}</span> ·{" "}
        {conversation.resellerName} ({conversation.storeName}) → {conversation.supplierName}
        {topic === null ? null : ` · ${topic}`}
        {orders.length > 0 ? ` · ${orders.join(", ")}` : null} · aberta{" "}
        <SmartDate date={conversation.createdAt} />
      </span>
    </span>
  );
}

const BACK_TO_INBOX = { to: "/admin/chamados", label: "Chamados" } as const;

/** What the team sees of a reseller ↔ supplier conversation: everything, and no reply box. */
export function AdminConversationView({ ticketId }: { ticketId: string }) {
  const query = useQuery(staffConversationQueryOptions(ticketId));
  if (query.isPending) {
    return <Skeleton className="h-96 rounded-2xl" aria-label="Carregando conversa" />;
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  return (
    <AdminPage
      back={BACK_TO_INBOX}
      title={query.data.conversation.subject}
      description={<ConversationLine view={query.data} />}
    >
      <AdminPanel
        title="Conversa"
        description={<ReadOnlyNotice />}
        count={query.data.messages.length}
        className="max-w-4xl"
      >
        <TicketThread
          messages={query.data.messages}
          events={query.data.events}
          perspective={TEAM_CONVERSATION}
        />
      </AdminPanel>
    </AdminPage>
  );
}
