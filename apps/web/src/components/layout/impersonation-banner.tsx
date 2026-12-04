import { BRAZIL_TIME_ZONE } from "@sellbridge/shared/brazil-time";
import { EyeIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { takeReturnPath } from "@/features/admin/impersonation-return";
import { authClient } from "@/lib/auth-client";

const endTime = new Intl.DateTimeFormat("pt-BR", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: BRAZIL_TIME_ZONE,
});

/**
 * Always visible while an admin is inside a customer's account: until when, what stays off
 * (the server refuses it, see `lib/server/impersonation-rules.ts`) and the way back.
 */
export function ImpersonationBanner({
  customerName,
  endsAt,
}: {
  customerName: string;
  endsAt: string | null;
}) {
  const [isLeaving, setIsLeaving] = useState(false);

  async function stopImpersonating() {
    setIsLeaving(true);
    const result = await authClient.admin.stopImpersonating();
    if (result.error) {
      setIsLeaving(false);
      toast.error("Você continua na conta do cliente. Toque em Voltar à equipe de novo.");
      return;
    }
    // A plain page load: a router link would carry the customer's `?perfil=` back to the admin.
    window.location.assign(takeReturnPath());
  }

  return (
    <aside
      aria-label="Acesso como cliente"
      className="sticky top-0 z-20 flex items-center justify-center gap-3 bg-amber-400 px-4 py-2 text-sm text-amber-950"
    >
      <Icon icon={EyeIcon} className="size-4 shrink-0" aria-hidden="true" />
      {/* On a phone the bar keeps to who and until when; the rest would take a third of the screen. */}
      <span className="min-w-0">
        Você está usando a conta de <strong className="font-semibold">{customerName}</strong>
        {endsAt === null ? "" : ` até ${endTime.format(new Date(endsAt))}`}.
        <span className="hidden sm:inline"> Tudo o que fizer fica registrado com o seu nome.</span>
        <span className="hidden text-xs text-amber-900 sm:block">
          Só fica bloqueado o que fala em nome do cliente: abrir ou avaliar chamados, conversar com
          fornecedores e limpar os avisos.
        </span>
      </span>
      {/* The after layer stretches the 28px button to the bar's full height: a 44px target. */}
      <Button
        size="xs"
        className="relative shrink-0 bg-amber-950 text-amber-50 after:absolute after:-inset-x-1 after:-inset-y-2 hover:bg-amber-900"
        disabled={isLeaving}
        onClick={() => void stopImpersonating()}
      >
        Voltar à equipe
      </Button>
    </aside>
  );
}
