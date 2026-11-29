import type { TicketEventView, TicketThread } from "@sellbridge/database/repositories";
import { staffResponseStateText } from "@/features/support/response-time";
import { ticketTopicLabel } from "@/features/support/ticket-audience";
import {
  TICKET_CATEGORIES,
  TICKET_CATEGORY_LABELS,
  TICKET_PRIORITIES,
  TICKET_PRIORITY_LABELS,
  TICKET_STATUS_LABELS,
  type TicketCategory,
  type TicketPriority,
} from "@sellbridge/shared/schemas";
import {
  hasStaffPermission,
  STAFF_ROLE_LABELS,
  staffRoleOf,
} from "@sellbridge/shared/staff-access";
import { MAX_RATING } from "@sellbridge/shared/ticket-rules";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { AdminFacts, AdminPanel, type AdminFact } from "@/components/admin-console";
import { SmartDate } from "@/components/data/smart-date";
import { TicketDeadlineStatus } from "@/components/admin-tickets/ticket-statuses";
import { RatingStars } from "@/components/support/ticket-rating";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  staffAssignTicket,
  staffSetTicketCategory,
  staffSetTicketPriority,
} from "@/features/support/support.functions";
import { supportTeamQueryOptions } from "@/features/support/support.queries";
import { errorMessage } from "@/lib/errors";

type Ticket = TicketThread["ticket"];

const NOBODY = "__nobody__";

function useTicketChange<TInput>(run: (input: TInput) => Promise<unknown>, success: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: async () => {
      toast.success(success);
      await queryClient.invalidateQueries({ queryKey: ["tickets"] });
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
}

type AssignChange = ReturnType<typeof useTicketChange<string | null>>;

/** Supervisors and admins hand the ticket to anyone on the team. */
function TeamAssigneeSelect({ ticket, assign }: { ticket: Ticket; assign: AssignChange }) {
  const team = useQuery(supportTeamQueryOptions());
  return (
    <Select
      value={ticket.assigneeId ?? NOBODY}
      disabled={assign.isPending}
      onValueChange={(next) => assign.mutate(next === NOBODY ? null : next)}
    >
      <SelectTrigger aria-label="Responsável pelo chamado" className="w-full">
        <SelectValue>{ticket.assigneeName ?? "Sem responsável"}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NOBODY}>Sem responsável</SelectItem>
        {(team.data ?? []).map((member) => {
          const role = staffRoleOf(member.role);
          return (
            <SelectItem key={member.id} value={member.id}>
              {member.name}
              {role ? ` · ${STAFF_ROLE_LABELS[role]}` : ""}
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}

/** The coordination's shortcut from a ticket to how its holder is doing. */
function AssigneePerformanceLink({ ticket, role }: { ticket: Ticket; role: string }) {
  if (ticket.assigneeId === null || !hasStaffPermission(role, "support.metrics")) {
    return null;
  }
  return (
    <Link
      to="/admin/chamados/metricas"
      search={{ pessoa: ticket.assigneeId }}
      className="block w-fit rounded text-xs text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      Ver desempenho de {ticket.assigneeName?.split(" ")[0] ?? "quem responde"}
    </Link>
  );
}

/**
 * Supervisors pick anyone on the team; an agent can only take a ticket nobody has or hand
 * their own back to the queue (the server enforces the same rule).
 */
function AssigneeControl({ ticket, viewer }: { ticket: Ticket; viewer: Viewer }) {
  const assign = useTicketChange(
    (assigneeId: string | null) => staffAssignTicket({ data: { ticketId: ticket.id, assigneeId } }),
    "Responsável atualizado",
  );
  if (hasStaffPermission(viewer.role, "support.assign_others")) {
    return (
      <div className="space-y-1.5">
        <TeamAssigneeSelect ticket={ticket} assign={assign} />
        <AssigneePerformanceLink ticket={ticket} role={viewer.role} />
      </div>
    );
  }
  if (ticket.assigneeId === null) {
    return (
      <Button
        size="sm"
        disabled={assign.isPending}
        onClick={() => assign.mutate(viewer.userId)}
        className="w-fit"
      >
        Assumir chamado
      </Button>
    );
  }
  if (ticket.assigneeId === viewer.userId) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">Você</span>
        <Button
          size="sm"
          variant="ghost"
          disabled={assign.isPending}
          onClick={() => assign.mutate(null)}
        >
          Devolver para a fila
        </Button>
      </div>
    );
  }
  return <span className="text-sm">{ticket.assigneeName}</span>;
}

function PriorityControl({ ticket }: { ticket: Ticket }) {
  const change = useTicketChange(
    (priority: TicketPriority) =>
      staffSetTicketPriority({ data: { ticketId: ticket.id, priority } }),
    "Prioridade atualizada",
  );
  return (
    <Select
      value={ticket.priority}
      disabled={change.isPending}
      onValueChange={(next) => {
        const priority = TICKET_PRIORITIES.find((option) => option === next);
        if (priority) {
          change.mutate(priority);
        }
      }}
    >
      <SelectTrigger aria-label="Prioridade do chamado" className="w-full">
        <SelectValue>{TICKET_PRIORITY_LABELS[ticket.priority]}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {TICKET_PRIORITIES.map((priority) => (
          <SelectItem key={priority} value={priority}>
            {TICKET_PRIORITY_LABELS[priority]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function CategoryControl({ ticket }: { ticket: Ticket }) {
  const change = useTicketChange(
    (category: TicketCategory) =>
      staffSetTicketCategory({ data: { ticketId: ticket.id, category } }),
    "Tema atualizado",
  );
  return (
    <Select
      value={ticket.category}
      disabled={change.isPending}
      onValueChange={(next) => {
        const category = TICKET_CATEGORIES.find((option) => option === next);
        if (category) {
          change.mutate(category);
        }
      }}
    >
      <SelectTrigger aria-label="Tema do chamado" className="w-full">
        <SelectValue>{ticketTopicLabel(ticket.category, ticket.tenantKind)}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {TICKET_CATEGORIES.map((category) => (
          <SelectItem key={category} value={category}>
            {ticketTopicLabel(category, ticket.tenantKind)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function ResponseState({ ticket }: { ticket: Ticket }) {
  const text = staffResponseStateText(ticket.status, ticket.awaitingSince);
  if (text !== null) {
    return <span className="font-normal text-muted-foreground">{text}</span>;
  }
  return (
    <TicketDeadlineStatus
      status={ticket.status}
      priority={ticket.priority}
      awaitingSince={ticket.awaitingSince}
    />
  );
}

interface Viewer {
  userId: string;
  role: string;
}

function ratingFact(ticket: Ticket): AdminFact[] {
  if (ticket.rating === null) {
    return [];
  }
  return [
    {
      key: "rating",
      label: "Avaliação do revendedor",
      value: (
        <span className="grid gap-1">
          <RatingStars rating={ticket.rating} />
          {ticket.ratingComment ? (
            <span className="text-sm font-normal text-muted-foreground">
              “{ticket.ratingComment}”
            </span>
          ) : null}
        </span>
      ),
    },
  ];
}

function triageFacts(ticket: Ticket, viewer: Viewer): AdminFact[] {
  return [
    {
      key: "assignee",
      label: "Responsável",
      value: <AssigneeControl ticket={ticket} viewer={viewer} />,
    },
    { key: "priority", label: "Prioridade", value: <PriorityControl ticket={ticket} /> },
    { key: "category", label: "Tema", value: <CategoryControl ticket={ticket} /> },
    { key: "deadline", label: "Prazo de resposta", value: <ResponseState ticket={ticket} /> },
    ...(ticket.firstResponseAt === null
      ? []
      : [
          {
            key: "first-response",
            label: "Primeira resposta",
            value: <SmartDate date={ticket.firstResponseAt} />,
          },
        ]),
    ...ratingFact(ticket),
  ];
}

/** Who handles the ticket, how urgent it is, its deadline and how the reseller rated it. */
export function TicketTriagePanel({ ticket, viewer }: { ticket: Ticket; viewer: Viewer }) {
  return (
    <AdminPanel title="Atendimento" label="Atendimento">
      <AdminFacts facts={triageFacts(ticket, viewer)} />
    </AdminPanel>
  );
}

function labelOf(labels: Readonly<Record<string, string>>, value: string | null): string {
  if (value === null) {
    return "—";
  }
  return labels[value] ?? value;
}

/** One line per change, written like a sentence: "Ana assumiu", "Prioridade: Normal → Alta". */
function describeEvent(event: TicketEventView): string {
  if (event.automatic) {
    return "Encerrado automaticamente por falta de retorno";
  }
  const actor = event.actorName ?? "Usuário removido";
  if (event.type === "status_changed") {
    return `${actor}: ${labelOf(TICKET_STATUS_LABELS, event.fromValue)} → ${labelOf(TICKET_STATUS_LABELS, event.toValue)}`;
  }
  if (event.type === "assigned") {
    if (event.toValue === null) {
      return `${actor} devolveu para a fila`;
    }
    if (event.isSelfAssignment) {
      return `${actor} assumiu o chamado`;
    }
    return `${actor} passou para ${event.toValue}`;
  }
  if (event.type === "priority_changed") {
    return `${actor}: prioridade ${labelOf(TICKET_PRIORITY_LABELS, event.fromValue)} → ${labelOf(TICKET_PRIORITY_LABELS, event.toValue)}`;
  }
  if (event.type === "category_changed") {
    return `${actor}: tema ${labelOf(TICKET_CATEGORY_LABELS, event.fromValue)} → ${labelOf(TICKET_CATEGORY_LABELS, event.toValue)}`;
  }
  if (event.type === "order_linked") {
    return `${actor} vinculou o pedido #${event.toValue ?? ""}`;
  }
  if (event.type === "order_unlinked") {
    return `${actor} desvinculou o pedido #${event.fromValue ?? ""}`;
  }
  if (event.type === "follower_added") {
    return `${actor} adicionou ${event.toValue ?? "um colega"} ao chamado`;
  }
  return `${actor} avaliou com ${event.toValue ?? "?"} de ${MAX_RATING}`;
}

/** What changed on the ticket, newest first, for whoever picks it up next. */
export function TicketHistory({ events }: { events: readonly TicketEventView[] }) {
  if (events.length === 0) {
    return null;
  }
  return (
    <AdminPanel title="Histórico" label="Histórico" count={events.length}>
      <ol className="space-y-3">
        {events.toReversed().map((event) => (
          <li key={event.id} className="space-y-0.5">
            <p className="text-sm">{describeEvent(event)}</p>
            <SmartDate date={event.createdAt} className="text-xs text-muted-foreground" />
          </li>
        ))}
      </ol>
    </AdminPanel>
  );
}
