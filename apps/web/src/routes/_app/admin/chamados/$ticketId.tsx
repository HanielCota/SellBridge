import type { TicketStatus } from "@sellbridge/shared/schemas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useRef } from "react";
import { toast } from "sonner";
import { SmartDate } from "@/components/data/smart-date";
import { AdminDetailLayout, AdminPage, AdminPanel } from "@/components/admin-console";
import {
  TicketDeadlineStatus,
  TicketPriorityStatus,
  TicketStateStatus,
} from "@/components/admin-tickets/ticket-statuses";
import { TicketHistory, TicketTriagePanel } from "@/components/support/ticket-triage-panel";
import { ErrorState } from "@/components/feedback/error-state";
import {
  AdminComposer,
  type ComposerHandle,
  type ComposerMode,
} from "@/components/support/admin-composer";
import { AssistantAnswerNote } from "@/components/support/assistant-answer-note";
import { TicketCustomerPanel } from "@/components/support/ticket-customer-panel";
import { LinkedOrdersCard } from "@/components/support/linked-orders-card";
import { ReturnClaimDecision } from "@/components/support/return-claim-decision";
import { TicketThread } from "@/components/support/ticket-thread";
import { AdminConversationView } from "@/components/supplier-support/admin-conversation-view";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import {
  type staffGetTicket,
  staffMarkTicketRead,
  staffSetTicketStatus,
} from "@/features/support/support.functions";
import { firstName, quoteMessage } from "@/features/support/reply-templates";
import {
  REQUESTER_KIND_LABELS,
  replyTemplatesFor,
  ticketTopicLabel,
} from "@/features/support/ticket-audience";
import { staffTicketQueryOptions } from "@/features/support/support.queries";
import { messageToMarkRead, useMarkTicketRead } from "@/features/support/use-mark-ticket-read";
import { NOT_SOLVED_MESSAGE } from "@/features/support/use-ticket-verdict";
import { hasStaffPermission } from "@sellbridge/shared/staff-access";
import { customerTicketTitle } from "@sellbridge/shared/support-topics";
import { AUTO_CLOSE_AFTER_DAYS, ticketCode } from "@sellbridge/shared/ticket-rules";
import { errorMessage } from "@/lib/errors";
import { prefetchOnServer } from "@/lib/prefetch";

type AdminTicketDetail = Awaited<ReturnType<typeof staffGetTicket>>;
type AdminTicket = AdminTicketDetail["ticket"];

export const Route = createFileRoute("/_app/admin/chamados/$ticketId")({
  loader: ({ context, params }) =>
    prefetchOnServer(context.queryClient, staffTicketQueryOptions(params.ticketId)),
  head: () => ({ meta: [{ title: "Chamado (equipe) | SellBridge" }] }),
  component: AdminTicketPage,
});

/** Only the team's ticket queries change; the customer-side lists stay cached. */
const STAFF_TICKETS_KEY = ["tickets", "admin"] as const;

/**
 * "Encerrar sem responder" sits one click away in the send menu, so a close comes with
 * "Reabrir" on its notice instead of a confirmation dialog.
 */
function useTicketStatusMutation(ticketId: string) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: (status: "open" | "closed") => staffSetTicketStatus({ data: { ticketId, status } }),
    onSuccess: async (_result, status) => {
      if (status === "closed") {
        toast.success("Chamado encerrado", {
          action: { label: "Reabrir", onClick: () => mutation.mutate("open") },
        });
      }
      if (status === "open") {
        toast.success("Chamado reaberto");
      }
      await queryClient.invalidateQueries({ queryKey: STAFF_TICKETS_KEY });
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
  return mutation;
}

function sentMessage(mode: ComposerMode, status: TicketStatus): string {
  if (mode === "note") {
    return "Nota interna salva";
  }
  if (status === "closed") {
    return "Resposta enviada e chamado encerrado";
  }
  if (status === "open") {
    return "Resposta enviada. O chamado continua esperando o suporte";
  }
  return `Resposta enviada. Sem retorno do cliente em ${AUTO_CLOSE_AFTER_DAYS} dias, o chamado encerra sozinho.`;
}

/**
 * The customer pressed "Não" under the last answer: the ticket is back in the queue with a
 * one-line message, and the agent needs to know their answer did not solve it.
 */
function reopenedByVerdict(detail: AdminTicketDetail): boolean {
  const last = detail.messages.at(-1);
  if (last === undefined || last.isAdmin) {
    return false;
  }
  return detail.ticket.status === "open" && last.body === NOT_SOLVED_MESSAGE;
}

function NotSolvedAlert() {
  return (
    <Alert className="border-amber-500/40 bg-amber-500/10">
      <AlertTitle>O cliente disse que a resposta não resolveu.</AlertTitle>
      <AlertDescription>Releia o caso e responda com o próximo passo.</AlertDescription>
    </Alert>
  );
}

function AdminTicketPage() {
  const { ticketId } = Route.useParams();
  const query = useQuery(staffTicketQueryOptions(ticketId));
  const { session } = Route.useRouteContext();
  useMarkTicketRead(
    ticketId,
    messageToMarkRead(query.data?.messages ?? [], session.user.id),
    staffMarkTicketRead,
  );

  if (query.isPending) {
    return <Skeleton className="h-96 rounded-2xl" aria-label="Carregando chamado" />;
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  // The team reads reseller ↔ supplier conversations; it does not work them as tickets.
  if (query.data.ticket.audience === "supplier") {
    return <AdminConversationView ticketId={ticketId} />;
  }
  return <AdminTicketWorkspace detail={query.data} />;
}

/** What the reply templates fill in: the customer's first name, the store and the agent. */
function replyTemplateContext(ticket: AdminTicketDetail["ticket"], agentName: string) {
  return {
    customerName: firstName(ticket.createdByName),
    storeName: ticket.tenantName,
    subject: ticket.subject,
    agentName,
  };
}

const BACK_TO_INBOX = { to: "/admin/chamados", label: "Chamados" } as const;

/** The work column: what needs a decision, then the conversation with the reply box under it. */
function AdminTicketWork({ detail }: { detail: AdminTicketDetail }) {
  const { session } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const statusMutation = useTicketStatusMutation(detail.ticket.id);
  const composerRef = useRef<ComposerHandle>(null);
  const { ticket, messages } = detail;

  return (
    <>
      {reopenedByVerdict(detail) ? <NotSolvedAlert /> : null}
      <ReturnClaimDecision claim={detail.returnClaim} viewerRole={session.user.role} />
      <AdminPanel title="Conversa" count={messages.length}>
        <div className="space-y-6">
          <AssistantAnswerNote answer={detail.assistantAnswer} />
          <TicketThread
            messages={messages}
            onQuote={(message) =>
              composerRef.current?.insert(quoteMessage(message.authorName, message.body))
            }
          />
          <AdminComposer
            ref={composerRef}
            ticketId={ticket.id}
            isClosed={ticket.status === "closed"}
            templates={replyTemplatesFor(ticket.tenantKind)}
            templateContext={replyTemplateContext(ticket, session.user.name)}
            isChangingStatus={statusMutation.isPending}
            onChangeStatus={(status) => statusMutation.mutate(status)}
            onSent={async (mode, status) => {
              toast.success(sentMessage(mode, status));
              await queryClient.invalidateQueries({ queryKey: STAFF_TICKETS_KEY });
            }}
          />
        </div>
      </AdminPanel>
    </>
  );
}

function AdminTicketWorkspace({ detail }: { detail: AdminTicketDetail }) {
  const { ticket } = detail;
  return (
    <AdminPage
      back={BACK_TO_INBOX}
      title={customerTicketTitle(ticket.subject)}
      description={<AdminTicketLine ticket={ticket} />}
    >
      <AdminDetailLayout
        main={<AdminTicketWork detail={detail} />}
        aside={<AdminTicketRail detail={detail} />}
      />
    </AdminPage>
  );
}

/** The rail: how the ticket is handled, who asks, what it is about, then what changed. */
function AdminTicketRail({ detail }: { readonly detail: AdminTicketDetail }) {
  const { session } = Route.useRouteContext();
  const { ticket } = detail;

  return (
    <>
      <TicketTriagePanel
        ticket={ticket}
        viewer={{ userId: session.user.id, role: session.user.role }}
      />
      <TicketCustomerPanel
        ticket={ticket}
        contact={detail.customerContact}
        relatedTickets={detail.relatedTickets}
        relatedTotal={detail.relatedTotal}
        access={{
          isSelf: ticket.createdById === session.user.id,
          canManageCustomers: hasStaffPermission(session.user.role, "customers.manage"),
          canImpersonate: hasStaffPermission(session.user.role, "customers.impersonate"),
        }}
      />
      <LinkedOrdersCard orders={detail.orders} subject={detail.subject} />
      <TicketHistory events={detail.events} />
    </>
  );
}

/**
 * The header's one line: state, deadline and priority as pills, then who asks and about what.
 * Each piece is its own element, so the requester kind and the topic read as words of their own.
 */
function AdminTicketLine({ ticket }: { readonly ticket: AdminTicket }) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
      <TicketStateStatus status={ticket.status} />
      <TicketDeadlineStatus
        status={ticket.status}
        priority={ticket.priority}
        awaitingSince={ticket.awaitingSince}
      />
      <TicketPriorityStatus priority={ticket.priority} named />
      <span aria-hidden="true">·</span>
      <span className="font-mono">#{ticketCode(ticket.id)}</span>
      <span aria-hidden="true">·</span>
      <span>{REQUESTER_KIND_LABELS[ticket.tenantKind]}</span>
      <span aria-hidden="true">·</span>
      <span>{ticketTopicLabel(ticket.category, ticket.tenantKind)}</span>
      <span aria-hidden="true">·</span>
      <span>{ticket.tenantName}</span>
      <span aria-hidden="true">·</span>
      <span>
        aberto <SmartDate date={ticket.createdAt} />
      </span>
    </span>
  );
}
