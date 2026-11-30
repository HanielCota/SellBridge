import { Icon } from "@/components/icons/icon";
import { UsersGroupRoundedIcon } from "@/components/icons/solar";
import type { StaffMember } from "@sellbridge/database/repositories";
import {
  hasStaffPermission,
  STAFF_ROLE_LABELS,
  staffRoleOf,
} from "@sellbridge/shared/staff-access";
import { queryOptions, useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { createServerColumnHelper, DataTable } from "@/components/data/data-table";
import { SmartDate } from "@/components/data/smart-date";
import { AdminPage, AdminPanel, AdminStatus, type AdminTone } from "@/components/admin-console";
import { TeamInviteDialog } from "@/components/admin/team-invite-dialog";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { UserAvatar } from "@/components/layout/user-avatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { adminListTeam, adminResendTeamInvite } from "@/features/admin/team.functions";
import { errorMessage } from "@/lib/errors";
import { prefetchOnServer } from "@/lib/prefetch";
import { DisabledHint, Hint, HintedText } from "@/components/ui/hint";
import { ACTION_ICONS, STAFF_ROLE_HINTS, TERM_HINTS } from "@/components/icons/action-icons";

const teamQueryOptions = () => queryOptions({ queryKey: ["team"], queryFn: () => adminListTeam() });

export const Route = createFileRoute("/_app/admin/equipe")({
  loader: ({ context }) => prefetchOnServer(context.queryClient, teamQueryOptions()),
  head: () => ({ meta: [{ title: "Acessos da equipe | SellBridge" }] }),
  component: TeamPage,
});

type MemberState = "active" | "invited" | "blocked";

const InviteIcon = ACTION_ICONS.inviteMember.icon;
const ResendIcon = ACTION_ICONS.resendInvite.icon;

const STATE_TONE: Record<MemberState, { tone: AdminTone; label: string }> = {
  active: { tone: "success", label: "Ativa" },
  invited: { tone: "info", label: "Convite enviado" },
  blocked: { tone: "danger", label: "Bloqueada" },
};

function memberState(member: StaffMember): MemberState {
  if (member.banned) {
    return "blocked";
  }
  return member.lastSeenAt === null ? "invited" : "active";
}

/** The role in words; its hint explains what the role may do. */
function RoleLabel({ role }: { role: string }) {
  const staffRole = staffRoleOf(role);
  if (staffRole === null) {
    return <span className="text-sm">{role}</span>;
  }
  return (
    <HintedText label={STAFF_ROLE_HINTS[staffRole]} className="inline-flex text-sm font-medium">
      {STAFF_ROLE_LABELS[staffRole]}
    </HintedText>
  );
}

/** Support roles lead to their sheet on the performance screen, for whoever may see it. */
function PerformanceLink({ member }: { member: StaffMember }) {
  const { session } = Route.useRouteContext();
  const role = staffRoleOf(member.role);
  const answersTickets = role === "agent" || role === "supervisor";
  if (!answersTickets || !hasStaffPermission(session.user.role, "support.metrics")) {
    return null;
  }
  return (
    <Link
      to="/admin/chamados/metricas"
      search={{ pessoa: member.id }}
      className="block w-fit rounded text-footnote text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      Ver desempenho
    </Link>
  );
}

function MemberStatus({ member }: { member: StaffMember }) {
  const state = memberState(member);
  const status = <AdminStatus {...STATE_TONE[state]} />;
  if (state !== "invited") {
    return status;
  }
  return (
    <HintedText label={TERM_HINTS.invitePending} className="inline-flex">
      {status}
    </HintedText>
  );
}

function MemberIdentity({ member }: { member: StaffMember }) {
  return (
    <div className="flex max-w-72 min-w-0 items-center gap-3">
      <UserAvatar name={member.name} image={member.image} className="size-9 text-xs" />
      <div className="min-w-0">
        <Link
          to="/admin/clientes/$userId"
          params={{ userId: member.id }}
          className="block truncate font-medium underline-offset-4 hover:underline"
          title={member.name}
        >
          {member.name}
        </Link>
        <p className="truncate text-footnote text-muted-foreground" title={member.email}>
          {member.email}
        </p>
      </div>
    </div>
  );
}

function ResendInvite({ member, canInvite }: { member: StaffMember; canInvite: boolean }) {
  const resend = useMutation({
    mutationFn: async () => adminResendTeamInvite({ data: { userId: member.id } }),
    onSuccess: () => toast.success(`Convite reenviado para ${member.email}`),
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
  if (!canInvite || memberState(member) !== "invited") {
    return null;
  }
  return (
    <Hint label={ACTION_ICONS.resendInvite.hint} openOnTap={false}>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={resend.isPending}
        onClick={() => resend.mutate()}
        aria-label={`Reenviar convite para ${member.name}`}
      >
        <Icon icon={ResendIcon} aria-hidden="true" />
        Reenviar convite
      </Button>
    </Hint>
  );
}

const columnHelper = createServerColumnHelper<StaffMember & { canInvite: boolean }>();
const columns = columnHelper.columns([
  columnHelper.accessor("name", {
    header: "Pessoa",
    cell: (info) => <MemberIdentity member={info.row.original} />,
  }),
  columnHelper.accessor("role", {
    header: () => (
      <HintedText label={TERM_HINTS.staffRole} className="hinted-term">
        Cargo
      </HintedText>
    ),
    cell: (info) => (
      <div className="space-y-0.5">
        <RoleLabel role={info.getValue()} />
        <PerformanceLink member={info.row.original} />
      </div>
    ),
  }),
  columnHelper.display({
    id: "state",
    header: "Situação",
    cell: (info) => <MemberStatus member={info.row.original} />,
  }),
  columnHelper.accessor("lastSeenAt", {
    header: "Último acesso",
    cell: (info) => {
      const seen = info.getValue();
      return seen === null ? (
        <span className="text-muted-foreground">Ainda não entrou</span>
      ) : (
        <SmartDate date={seen} className="whitespace-nowrap text-muted-foreground" />
      );
    },
  }),
  columnHelper.display({
    id: "actions",
    header: () => <span className="sr-only">Ações</span>,
    cell: (info) => (
      <ResendInvite member={info.row.original} canInvite={info.row.original.canInvite} />
    ),
  }),
]);

function MobileMemberRow({ member }: { member: StaffMember & { canInvite: boolean } }) {
  return (
    <div className="space-y-3">
      <MemberIdentity member={member} />
      <div className="flex flex-wrap items-center justify-between gap-2 pl-12">
        <div className="flex items-center gap-3">
          <RoleLabel role={member.role} />
          <MemberStatus member={member} />
        </div>
        <PerformanceLink member={member} />
        <ResendInvite member={member} canInvite={member.canInvite} />
      </div>
    </div>
  );
}

function TeamSkeleton() {
  return (
    <div className="space-y-4 p-5" aria-hidden="true">
      {Array.from({ length: 4 }, (_, index) => (
        <div key={index} className="flex items-center gap-3">
          <Skeleton className="size-9 rounded-full" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-3 w-56" />
          </div>
          <Skeleton className="hidden h-4 w-24 md:block" />
          <Skeleton className="hidden h-4 w-28 md:block" />
        </div>
      ))}
    </div>
  );
}

function InviteButton({ canInvite, onClick }: { canInvite: boolean; onClick: () => void }) {
  return (
    <DisabledHint
      reason={canInvite ? undefined : "Só um dono da plataforma convida pessoas para a equipe"}
    >
      <Hint label={canInvite ? ACTION_ICONS.inviteMember.hint : undefined} openOnTap={false}>
        <Button type="button" onClick={onClick} disabled={!canInvite}>
          <Icon icon={InviteIcon} aria-hidden="true" />
          Convidar pessoa
        </Button>
      </Hint>
    </DisabledHint>
  );
}

type TeamQuery = ReturnType<typeof useTeam>;

function useTeam() {
  return useQuery(teamQueryOptions());
}

function TeamList({ query }: { query: TeamQuery }) {
  if (query.isPending) {
    return <TeamSkeleton />;
  }
  if (query.isError) {
    return (
      <div className="p-4">
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  const { members, canInvite } = query.data;
  if (members.length === 0) {
    return (
      <EmptyState
        bare
        icon={UsersGroupRoundedIcon}
        title="Ninguém na equipe ainda"
        description="Convide quem vai responder os chamados e cuidar dos clientes."
      />
    );
  }
  return (
    <DataTable
      columns={columns}
      data={members.map((member) => ({ ...member, canInvite }))}
      getRowId={(row) => row.id}
      caption="Equipe do SellBridge"
      bare
      renderMobileRow={(row) => <MobileMemberRow member={row} />}
    />
  );
}

/** One table of the team; inviting is the page's one main action, in the header. */
function TeamPage() {
  const [inviting, setInviting] = useState(false);
  const query = useTeam();
  const canInvite = query.data?.canInvite ?? false;
  return (
    <AdminPage
      title="Acessos da equipe"
      description="Quem atende os chamados e cuida dos clientes, com o cargo de cada pessoa."
      actions={<InviteButton canInvite={canInvite} onClick={() => setInviting(true)} />}
    >
      <AdminPanel
        title="Pessoas da equipe"
        {...(query.data === undefined ? {} : { count: query.data.members.length })}
        flush
      >
        <TeamList query={query} />
      </AdminPanel>
      <TeamInviteDialog open={inviting} onClose={() => setInviting(false)} />
    </AdminPage>
  );
}
