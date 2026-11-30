import type { StaffMember } from "@sellbridge/database/repositories";
import { STAFF_ROLE_LABELS, STAFF_ROLES, staffRoleOf } from "@sellbridge/shared/staff-access";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { Icon, type IconData } from "@/components/icons/icon";
import {
  CloseCircleIcon,
  LockIcon,
  LockUnlockedIcon,
  MenuDotsIcon,
  ShieldUserIcon,
  UserCheckIcon,
} from "@/components/icons/solar";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  adminCancelTeamInvite,
  adminChangeTeamRole,
  adminSetTeamAccess,
} from "@/features/admin/team.functions";
import { teamTabOf } from "@/features/admin/team-access";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

export interface TeamRow extends StaffMember {
  lockedReason: string | null;
  canInvite: boolean;
  viewerId: string;
}

/** Runs a team change, confirms it with a toast and refreshes the team list. */
function useTeamAction<TInput>(action: (input: TInput) => Promise<unknown>, success: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: action,
    onSuccess: async () => {
      toast.success(success);
      await queryClient.invalidateQueries({ queryKey: ["team"] });
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
}

function useRoleChange(member: TeamRow) {
  return useTeamAction((role: string) => {
    const next = staffRoleOf(role);
    if (next === null) {
      throw new Error(`Unknown staff role: ${role}`);
    }
    return adminChangeTeamRole({ data: { userId: member.id, role: next } });
  }, `Cargo de ${member.name} atualizado`);
}

/** The role in place: a dropdown for an owner, plain text when the row is fixed. */
export function TeamRoleSelect({ member }: { member: TeamRow }) {
  const change = useRoleChange(member);
  const role = staffRoleOf(member.role);
  const label = role === null ? member.role : STAFF_ROLE_LABELS[role];
  if (!member.canInvite || member.lockedReason !== null || role === null) {
    return <span className="text-sm font-medium">{label}</span>;
  }
  return (
    <Select
      value={role}
      disabled={change.isPending}
      onValueChange={(next) => {
        if (next !== role) change.mutate(next);
      }}
    >
      <SelectTrigger aria-label={`Cargo de ${member.name}`} size="sm" className="w-36">
        <SelectValue>{label}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {STAFF_ROLES.map((option) => (
          <SelectItem key={option} value={option}>
            {STAFF_ROLE_LABELS[option]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function MenuItem({
  icon,
  label,
  destructive = false,
  onSelect,
}: {
  icon: IconData;
  label: string;
  destructive?: boolean;
  onSelect: () => void;
}) {
  return (
    <DropdownMenuItem
      variant={destructive ? "destructive" : "default"}
      className={cn(!destructive && "text-foreground *:[svg]:text-foreground")}
      onSelect={onSelect}
    >
      <Icon icon={icon} aria-hidden="true" />
      {label}
    </DropdownMenuItem>
  );
}

function RoleSubmenu({ member }: { member: TeamRow }) {
  const change = useRoleChange(member);
  const role = staffRoleOf(member.role) ?? "";
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <Icon icon={ShieldUserIcon} aria-hidden="true" />
        Trocar cargo
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <DropdownMenuRadioGroup
          value={role}
          onValueChange={(next) => {
            if (next !== role) change.mutate(next);
          }}
        >
          {STAFF_ROLES.map((option) => (
            <DropdownMenuRadioItem key={option} value={option}>
              {STAFF_ROLE_LABELS[option]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

type PendingDialog = "remove_access" | "cancel_invite" | null;

function AccessDialogs({
  member,
  open,
  onClose,
}: {
  member: TeamRow;
  open: PendingDialog;
  onClose: () => void;
}) {
  const removeAccess = useTeamAction(
    () => adminSetTeamAccess({ data: { userId: member.id, active: false } }),
    `${member.name} não tem mais acesso ao painel`,
  );
  const cancelInvite = useTeamAction(
    () => adminCancelTeamInvite({ data: { userId: member.id } }),
    `Convite de ${member.name} cancelado`,
  );
  const onOpenChange = (next: boolean) => {
    if (!next) onClose();
  };
  return (
    <>
      <ConfirmDialog
        open={open === "remove_access"}
        onOpenChange={onOpenChange}
        title={`Tirar o acesso de ${member.name}?`}
        description="A pessoa sai do painel na hora. Os chamados com ela voltam para a fila, sem responsável. O histórico e o desempenho continuam no relatório. Dá para devolver o acesso depois, na aba Sem acesso."
        confirmLabel="Tirar o acesso"
        pendingLabel="Tirando o acesso…"
        destructive
        isPending={removeAccess.isPending}
        onConfirm={() => removeAccess.mutate(undefined, { onSuccess: onClose })}
      />
      <ConfirmDialog
        open={open === "cancel_invite"}
        onOpenChange={onOpenChange}
        title={`Cancelar o convite de ${member.name}?`}
        description="O link do e-mail para de funcionar e a pessoa sai da lista. Para chamá-la de novo, use Convidar pessoa."
        confirmLabel="Cancelar convite"
        cancelLabel="Manter convite"
        pendingLabel="Cancelando…"
        destructive
        isPending={cancelInvite.isPending}
        onConfirm={() => cancelInvite.mutate(undefined, { onSuccess: onClose })}
      />
    </>
  );
}

function AccessItem({ member, onRemove }: { member: TeamRow; onRemove: () => void }) {
  const giveBack = useTeamAction(
    () => adminSetTeamAccess({ data: { userId: member.id, active: true } }),
    `${member.name} voltou a ter acesso ao painel`,
  );
  if (member.banned) {
    return (
      <MenuItem
        icon={LockUnlockedIcon}
        label="Devolver o acesso"
        onSelect={() => giveBack.mutate(undefined)}
      />
    );
  }
  return <MenuItem icon={LockIcon} label="Tirar o acesso" destructive onSelect={onRemove} />;
}

/** The ⋯ menu of a row: the sheet for everyone; role, invite and access for an owner. */
export function TeamMemberMenu({ member }: { member: TeamRow }) {
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<PendingDialog>(null);
  const canChange = member.canInvite && member.lockedReason === null;
  const isInvite = teamTabOf(member) === "invited";
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon" aria-label={`Ações de ${member.name}`}>
            <Icon icon={MenuDotsIcon} aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          <MenuItem
            icon={UserCheckIcon}
            label="Abrir a ficha"
            onSelect={() =>
              void navigate({ to: "/admin/clientes/$userId", params: { userId: member.id } })
            }
          />
          {canChange ? (
            <>
              <RoleSubmenu member={member} />
              <DropdownMenuSeparator />
              {isInvite ? (
                <MenuItem
                  icon={CloseCircleIcon}
                  label="Cancelar convite"
                  destructive
                  onSelect={() => setDialog("cancel_invite")}
                />
              ) : null}
              <AccessItem member={member} onRemove={() => setDialog("remove_access")} />
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <AccessDialogs member={member} open={dialog} onClose={() => setDialog(null)} />
    </>
  );
}
