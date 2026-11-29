import {
  CopyIcon,
  KeyIcon,
  LockIcon,
  LockUnlockedIcon,
  Login2Icon,
  MenuDotsIcon,
  PassportMinimalisticIcon,
} from "@/components/icons/solar";
import { Icon, type IconData } from "@/components/icons/icon";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { BanDialogFields } from "@/components/admin/customer-access";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  adminSendCustomerPasswordReset,
  adminSetCustomerBan,
} from "@/features/admin/customers.functions";
import { useAdminAction } from "@/features/admin/use-admin-action";
import { useImpersonate } from "@/features/admin/use-impersonate";
import { copyToClipboard } from "@/lib/clipboard";
import { cn } from "@/lib/utils";
import { ACTION_ICONS, CONTROL_HINTS } from "@/components/icons/action-icons";
import { Hint } from "@/components/ui/hint";

interface RowCustomer {
  id: string;
  name: string;
  email: string;
  banned: boolean;
}

function ActionItem({
  icon,
  label,
  destructive = false,
  disabled = false,
  onSelect,
}: {
  icon: IconData;
  label: string;
  destructive?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <DropdownMenuItem
      variant={destructive ? "destructive" : "default"}
      className={cn(!destructive && "text-foreground *:[svg]:text-foreground")}
      disabled={disabled}
      onSelect={onSelect}
    >
      <Icon icon={icon} aria-hidden="true" />
      {label}
    </DropdownMenuItem>
  );
}

/** Blocking asks first, with the reason the customer will see; unblocking acts at once. */
function useBanToggle(customer: RowCustomer) {
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [reason, setReason] = useState("");
  const toggle = useAdminAction(
    () =>
      adminSetCustomerBan({
        data: { userId: customer.id, banned: !customer.banned, reason: reason.trim() || undefined },
      }),
    customer.banned ? "Cliente desbloqueado" : "Cliente bloqueado e desconectado",
    () => setIsDialogOpen(false),
  );
  return { isDialogOpen, setIsDialogOpen, reason, setReason, toggle };
}

type BanToggle = ReturnType<typeof useBanToggle>;

function BanDialog({ customer, ban }: { customer: RowCustomer; ban: BanToggle }) {
  return (
    <ConfirmDialog
      open={ban.isDialogOpen}
      onOpenChange={ban.setIsDialogOpen}
      title={`Bloquear ${customer.name}?`}
      description="O cliente sai de todos os aparelhos e não consegue mais entrar até ser desbloqueado. Lojas e publicações continuam como estão."
      confirmLabel="Bloquear"
      pendingLabel="Bloqueando…"
      destructive
      isPending={ban.toggle.isPending}
      onConfirm={() => ban.toggle.mutate(undefined)}
    >
      <BanDialogFields reason={ban.reason} onReasonChange={ban.setReason} />
    </ConfirmDialog>
  );
}

/** Help the customer back into the account, or keep them out of it. */
function AccountItems({
  customer,
  isSelf,
  ban,
}: {
  customer: RowCustomer;
  isSelf: boolean;
  ban: BanToggle;
}) {
  const sendReset = useAdminAction(
    () => adminSendCustomerPasswordReset({ data: { userId: customer.id } }),
    "Link de redefinição enviado para o e-mail do cliente",
  );
  return (
    <>
      <ActionItem
        icon={KeyIcon}
        label="Enviar redefinição de senha"
        disabled={sendReset.isPending}
        onSelect={() => sendReset.mutate(undefined)}
      />
      <ActionItem
        icon={CopyIcon}
        label="Copiar e-mail"
        onSelect={() => void copyToClipboard(customer.email, "E-mail copiado")}
      />
      <DropdownMenuSeparator />
      {customer.banned ? (
        <ActionItem
          icon={LockUnlockedIcon}
          label="Desbloquear conta"
          disabled={ban.toggle.isPending}
          onSelect={() => ban.toggle.mutate(undefined)}
        />
      ) : (
        <ActionItem
          icon={LockIcon}
          label="Bloquear conta"
          destructive
          disabled={isSelf}
          onSelect={() => ban.setIsDialogOpen(true)}
        />
      )}
    </>
  );
}

/** Go where the customer's problems are: their account, their record or their tickets. */
function NavigationItems({ customer, isSelf }: { customer: RowCustomer; isSelf: boolean }) {
  const navigate = useNavigate();
  const { impersonate, pendingUserId } = useImpersonate();
  return (
    <>
      <ActionItem
        icon={Login2Icon}
        label="Entrar como cliente"
        disabled={isSelf || customer.banned || pendingUserId !== null}
        onSelect={() => void impersonate(customer.id)}
      />
      <ActionItem
        icon={PassportMinimalisticIcon}
        label="Abrir ficha completa"
        onSelect={() =>
          void navigate({ to: "/admin/clientes/$userId", params: { userId: customer.id } })
        }
      />
      <ActionItem
        icon={ACTION_ICONS.tickets.icon}
        label="Ver chamados"
        onSelect={() => void navigate({ to: "/admin/chamados", search: { query: customer.email } })}
      />
    </>
  );
}

/**
 * The shortcuts an admin reaches for on a customer, one click from the table: open their
 * account, their record or tickets, help them back into it, or lock it.
 */
export function CustomerRowActions({
  customer,
  isSelf,
}: {
  customer: RowCustomer;
  isSelf: boolean;
}) {
  const ban = useBanToggle(customer);
  return (
    <>
      <DropdownMenu>
        <Hint label={CONTROL_HINTS.customerActions} openOnTap={false}>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`Ações para ${customer.name}`}>
              <Icon icon={MenuDotsIcon} weight="bold" className="size-5" />
            </Button>
          </DropdownMenuTrigger>
        </Hint>
        <DropdownMenuContent align="end" className="w-60">
          <NavigationItems customer={customer} isSelf={isSelf} />
          <DropdownMenuSeparator />
          <AccountItems customer={customer} isSelf={isSelf} ban={ban} />
        </DropdownMenuContent>
      </DropdownMenu>
      <BanDialog customer={customer} ban={ban} />
    </>
  );
}
