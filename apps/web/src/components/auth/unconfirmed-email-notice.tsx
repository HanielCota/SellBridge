import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { LetterIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import {
  EmailDailyLimitText,
  ResendConfirmationButton,
} from "@/components/auth/resend-confirmation-button";
import type { ConfirmationLinkOutcome } from "@/features/auth/sign-in-error";

function EmailAddress({ email }: { email: string }) {
  return <strong className="font-medium wrap-anywhere text-foreground">{email}</strong>;
}

/** What the notice says happened to the link, in the words of what the server really did. */
function OutcomeText({ email, outcome }: { email: string; outcome: ConfirmationLinkOutcome }) {
  if (outcome === "daily_limit") {
    return <EmailDailyLimitText email={email} />;
  }
  if (outcome === "failed") {
    return (
      <span>
        Não conseguimos mandar o link para <EmailAddress email={email} /> agora. Toque em Reenviar
        e-mail ou tente entrar de novo em alguns minutos.
      </span>
    );
  }
  const when = outcome === "recently_sent" ? "Mandamos há menos de 1 minuto" : "Acabamos de mandar";
  return (
    <span>
      {when} um link novo para <EmailAddress email={email} />. Abra o e-mail e toque em Confirmar
      e-mail para entrar.
    </span>
  );
}

function NextStep({
  email,
  outcome,
}: {
  email: string;
  outcome: ConfirmationLinkOutcome;
}): ReactNode {
  if (outcome === "daily_limit") {
    return (
      <span className="text-sm text-muted-foreground">
        E-mail errado?{" "}
        <Link to="/cadastro" className="font-medium text-foreground underline underline-offset-4">
          Cadastrar com outro e-mail
        </Link>
      </span>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-x-1 text-sm text-muted-foreground">
      Não chegou?
      <ResendConfirmationButton
        email={email}
        variant="link"
        className="h-auto px-0 text-sm"
        justSent={outcome === "sent" || outcome === "recently_sent"}
      />
    </span>
  );
}

/** The password was right but the e-mail is not confirmed: says what became of the new link. */
export function UnconfirmedEmailNotice({
  email,
  outcome,
}: {
  email: string;
  outcome: ConfirmationLinkOutcome;
}) {
  return (
    <output className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-xl border bg-card px-4 py-3.5 text-left text-card-foreground">
      <Icon
        icon={LetterIcon}
        aria-hidden="true"
        className="row-span-3 mt-0.5 size-5 text-brand-text"
      />
      <strong className="font-medium text-foreground">Falta confirmar seu e-mail</strong>
      <span className="text-sm text-muted-foreground">
        <OutcomeText email={email} outcome={outcome} />
      </span>
      <NextStep email={email} outcome={outcome} />
    </output>
  );
}
