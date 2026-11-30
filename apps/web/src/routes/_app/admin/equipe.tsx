import { Icon } from "@/components/icons/icon";
import { UsersGroupRoundedIcon } from "@/components/icons/solar";
import {
  hasStaffPermission,
  STAFF_ROLE_LABELS,
  type StaffRole,
  staffRoleOf,
} from "@sellbridge/shared/staff-access";
import { queryOptions, useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { createServerColumnHelper, DataTable } from "@/components/data/data-table";
import { SmartDate } from "@/components/data/smart-date";
import {
  AdminPage,
  AdminPanel,
  AdminStatus,
  AdminTabs,
  type AdminTab,
  type AdminTone,
} from "@/components/admin-console";
import { TeamInviteDialog } from "@/components/admin/team-invite-dialog";
import {
  TeamMemberMenu,
  TeamRoleSelect,
  type TeamRow,
} from "@/components/admin/team-member-actions";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { UserAvatar } from "@/components/layout/user-avatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { adminListTeam, adminResendTeamInvite } from "@/features/admin/team.functions";
import { countTeamTabs, teamTabOf, type TeamTab } from "@/features/admin/team-access";
import { errorMessage } from "@/lib/errors";
import { prefetchOnServer } from "@/lib/prefetch";
import { formatShortDate } from "@/lib/relative-time";
import { DisabledHint, Hint } from "@/components/ui/hint";
import { ACTION_ICONS } from "@/components/icons/action-icons";

const teamQueryOptions = () => queryOptions({ queryKey: ["team"], queryFn: () => adminListTeam() });

const TAB_PARAMS = ["com-acesso", "convites", "sem-acesso"] as const;
type TabParam = (typeof TAB_PARAMS)[number];

const teamSearchSchema = z.object({ aba: z.enum(TAB_PARAMS).optional() });

const TAB_OF_PARAM: Record<TabParam, TeamTab> = {
  "com-acesso": "active",
  convites: "invited",
  "sem-acesso": "blocked",
};

export const Route = createFileRoute("/_app/admin/equipe")({
  validateSearch: teamSearchSchema,
  loader: ({ context }) => prefetchOnServer(context.queryClient, teamQueryOptions()),
  head: () => ({ meta: [{ title: "Acessos da equipe | SellBridge" }] }),
  component: TeamPage,
});

const InviteIcon = ACTION_ICONS.inviteMember.icon;
const ResendIcon = ACTION_ICONS.resendInvite.icon;

const TAB_ORDER: readonly TeamTab[] = ["active", "invited", "blocked"];

const TAB_COPY: Record<TeamTab, { label: string; param: TabParam }> = {
  active: { label: "Com acesso", param: "com-acesso" },
  invited: { label: "Convites pendentes", param: "convites" },
  blocked: { label: "Sem acesso", param: "sem-acesso" },
};

const STATE_TONE: Record<TeamTab, { tone: AdminTone; label: string }> = {
  active: { tone: "success", label: "Ativa" },
  invited: { tone: "info", label: "Convite enviado" },
  blocked: { tone: "neutral", label: "Sem acesso" },
};

const EMPTY_COPY: Record<TeamTab, { title: string; description: string }> = {
  active: {
    title: "Ninguém com acesso ainda",
    description: "Convide quem vai responder os chamados e cuidar dos clientes.",
  },
  invited: {
    title: "Nenhum convite esperando",
    description: "Todo mundo que foi convidado já criou a senha e entrou.",
  },
  blocked: {
    title: "Ninguém sem acesso",
    description: "Quando você tirar o acesso de alguém, a pessoa aparece aqui.",
  },
};

/** What each role may do, in the words of the screens it opens. */
const ROLE_POWERS: readonly { role: StaffRole; powers: readonly string[] }[] = [
  {
    role: "agent",
    powers: [
      "Responder e encerrar chamados",
      "Organizar a fila de chamados",
      "Entrar na conta do cliente só com chamado aberto",
    ],
  },
  {
    role: "supervisor",
    powers: [
      "Tudo do Atendente",
      "Passar chamados para outra pessoa",
      "Ver o Desempenho e o Relatório",
      "Decidir o crédito de uma devolução",
    ],
  },
  {
    role: "admin",
    powers: [
      "Tudo do Supervisor",
      "Clientes, fornecedores e produtos",
      "Configurações e Auditoria",
      "Convidar pessoas e trocar cargos",
    ],
  },
];

/** Support roles lead to their sheet on the performance screen, for whoever may see it. */
function PerformanceLink({ member }: { member: TeamRow }) {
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

function lockedNote(member: TeamRow): string {
  return member.id === member.viewerId
    ? "Não dá para mudar o próprio cargo"
    : "Dono da plataforma: vem da configuração";
}

function RoleCell({ member }: { member: TeamRow }) {
  const showLock = member.lockedReason !== null && member.canInvite;
  return (
    <div className="space-y-1">
      <TeamRoleSelect member={member} />
      {showLock ? (
        <p className="max-w-56 text-footnote text-muted-foreground">{lockedNote(member)}</p>
      ) : (
        <PerformanceLink member={member} />
      )}
    </div>
  );
}

function StateDetail({ member, tab }: { member: TeamRow; tab: TeamTab }) {
  if (tab === "invited") {
    return (
      <p className="text-footnote text-muted-foreground">
        Enviado em {formatShortDate(member.createdAt)}
      </p>
    );
  }
  if (member.lastSeenAt === null) {
    return <p className="text-footnote text-muted-foreground">Nunca entrou</p>;
  }
  return (
    <p className="text-footnote whitespace-nowrap text-muted-foreground">
      Último acesso <SmartDate date={member.lastSeenAt} />
    </p>
  );
}

/** The state pill and, under it, when: last access or the invite day. */
function StateCell({ member }: { member: TeamRow }) {
  const tab = teamTabOf(member);
  return (
    <div className="space-y-1">
      <AdminStatus {...STATE_TONE[tab]} />
      <StateDetail member={member} tab={tab} />
    </div>
  );
}

function MemberIdentity({ member }: { member: TeamRow }) {
  const isViewer = member.id === member.viewerId;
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
          {isViewer ? <span className="font-normal text-muted-foreground"> · você</span> : null}
        </Link>
        <p className="truncate text-footnote text-muted-foreground" title={member.email}>
          {member.email}
        </p>
      </div>
    </div>
  );
}

/** The invite tab's one quick action, next to the menu. */
function ResendInvite({ member }: { member: TeamRow }) {
  const resend = useMutation({
    mutationFn: async () => adminResendTeamInvite({ data: { userId: member.id } }),
    onSuccess: () => toast.success(`Convite reenviado para ${member.email}`),
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
  if (!member.canInvite || member.lockedReason !== null || teamTabOf(member) !== "invited") {
    return null;
  }
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={resend.isPending}
      onClick={() => resend.mutate()}
      aria-label={`Reenviar convite para ${member.name}`}
    >
      <Icon icon={ResendIcon} aria-hidden="true" />
      {resend.isPending ? "Reenviando…" : "Reenviar convite"}
    </Button>
  );
}

function RowActions({ member }: { member: TeamRow }) {
  return (
    <div className="flex items-center justify-end gap-1">
      <ResendInvite member={member} />
      <TeamMemberMenu member={member} />
    </div>
  );
}

const columnHelper = createServerColumnHelper<TeamRow>();
const columns = columnHelper.columns([
  columnHelper.accessor("name", {
    header: "Pessoa",
    cell: (info) => <MemberIdentity member={info.row.original} />,
  }),
  columnHelper.accessor("role", {
    header: "Cargo",
    cell: (info) => <RoleCell member={info.row.original} />,
  }),
  columnHelper.display({
    id: "state",
    header: "Situação",
    cell: (info) => <StateCell member={info.row.original} />,
  }),
  columnHelper.display({
    id: "actions",
    header: () => <span className="sr-only">Ações</span>,
    cell: (info) => <RowActions member={info.row.original} />,
  }),
]);

function MobileMemberRow({ member }: { member: TeamRow }) {
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <MemberIdentity member={member} />
        <TeamMemberMenu member={member} />
      </div>
      <div className="flex flex-wrap items-start justify-between gap-3 pl-12">
        <RoleCell member={member} />
        <StateCell member={member} />
        <ResendInvite member={member} />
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

function TeamList({ query, tab }: { query: TeamQuery; tab: TeamTab }) {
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
  const { members, canInvite, viewerId } = query.data;
  const rows = members
    .filter((member) => teamTabOf(member) === tab)
    .map((member) => ({ ...member, canInvite, viewerId }));
  if (rows.length === 0) {
    return <EmptyState bare icon={UsersGroupRoundedIcon} {...EMPTY_COPY[tab]} />;
  }
  return (
    <DataTable
      columns={columns}
      data={rows}
      getRowId={(row) => row.id}
      caption={TAB_COPY[tab].label}
      bare
      renderMobileRow={(row) => <MobileMemberRow member={row} />}
    />
  );
}

function RolePowers() {
  return (
    <AdminPanel title="O que cada cargo pode fazer">
      <div className="grid gap-4 sm:grid-cols-3">
        {ROLE_POWERS.map(({ role, powers }) => (
          <section key={role} className="space-y-2">
            <h3 className="text-subhead font-semibold">{STAFF_ROLE_LABELS[role]}</h3>
            <ul className="list-disc space-y-1 pl-4 text-footnote text-muted-foreground">
              {powers.map((power) => (
                <li key={power}>{power}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </AdminPanel>
  );
}

function teamTabs(counts: Record<TeamTab, number> | undefined): AdminTab[] {
  return TAB_ORDER.map((tab) => ({
    key: tab,
    label: TAB_COPY[tab].label,
    link: { to: "/admin/equipe", search: { aba: TAB_COPY[tab].param } },
    ...(counts === undefined ? {} : { count: counts[tab] }),
  }));
}

/** The team split by access; inviting is the page's one main action, in the header. */
function TeamPage() {
  const [inviting, setInviting] = useState(false);
  const search = Route.useSearch();
  const tab = TAB_OF_PARAM[search.aba ?? "com-acesso"];
  const query = useTeam();
  const canInvite = query.data?.canInvite ?? false;
  const counts = query.data === undefined ? undefined : countTeamTabs(query.data.members);
  return (
    <AdminPage
      title="Acessos da equipe"
      description="Quem entra no painel da equipe e com qual cargo. O desempenho de cada um fica em Desempenho do suporte."
      actions={<InviteButton canInvite={canInvite} onClick={() => setInviting(true)} />}
      tabs={<AdminTabs label="Acessos da equipe" tabs={teamTabs(counts)} current={tab} />}
    >
      <AdminPanel title={TAB_COPY[tab].label} flush>
        <TeamList query={query} tab={tab} />
      </AdminPanel>
      <RolePowers />
      <TeamInviteDialog open={inviting} onClose={() => setInviting(false)} />
    </AdminPage>
  );
}
