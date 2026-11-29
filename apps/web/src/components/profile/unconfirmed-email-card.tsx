import { LetterIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { useResendConfirmation } from "@/components/auth/resend-confirmation-button";
import { Button } from "@/components/ui/button";
import { CONFIRMATION_LINK_LIFETIME_TEXT } from "@/features/auth/confirmation-link";

/** An account already in the panel whose e-mail is not confirmed: here it asks for a new link. */
export function UnconfirmedEmailCard({ email }: { email: string }) {
  const resend = useResendConfirmation(
    email,
    "/perfil",
    "Enviamos um novo link. Confira sua caixa de entrada.",
  );
  return (
    <section
      aria-labelledby="unconfirmed-email-title"
      className="surface-card grid gap-4 rounded-3xl bg-card p-5 sm:grid-cols-[auto_1fr_auto] sm:items-center sm:p-6"
    >
      <Icon icon={LetterIcon} aria-hidden="true" className="size-6 text-brand-text" />
      <div className="min-w-0 space-y-1">
        <h2 id="unconfirmed-email-title" className="font-medium text-foreground">
          Falta confirmar seu e-mail
        </h2>
        <p className="text-sm text-muted-foreground">
          Mandamos um link para{" "}
          <strong className="font-medium wrap-anywhere text-foreground">{email}</strong>. Ele vale
          por {CONFIRMATION_LINK_LIFETIME_TEXT}. Venceu ou não chegou? Peça um novo.
        </p>
      </div>
      <Button
        type="button"
        variant="outline"
        size="lg"
        className="w-full sm:w-auto"
        disabled={resend.isPending}
        onClick={() => resend.mutate()}
      >
        {resend.isPending ? "Enviando…" : "Reenviar link"}
      </Button>
    </section>
  );
}
