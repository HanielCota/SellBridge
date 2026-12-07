import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CONFIRMATION_LINK_LIFETIME_TEXT } from "@/features/auth/confirmation-link";
import {
  CONFIRMATION_CALLBACK_URL,
  isEmailDailyLimit,
  resendFailureMessage,
} from "@/features/auth/sign-in-error";
import { authClient } from "@/lib/auth-client";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

type ResendOutcome = "sent" | "daily_limit";

/**
 * Sends the confirmation link to `email` again; shared by the sign-up, the login and the setup.
 * Once the address got today's most e-mails, `dailyLimitReached` replaces the button with the
 * `EmailDailyLimitMessage`: another tap could not send anything until tomorrow.
 */
export function useResendConfirmation(email: string, callbackURL: string, successMessage: string) {
  const [dailyLimitReached, setDailyLimitReached] = useState(false);
  const mutation = useMutation({
    mutationFn: async (): Promise<ResendOutcome> => {
      const result = await authClient.sendVerificationEmail({ email, callbackURL });
      if (result.error === null) {
        return "sent";
      }
      if (isEmailDailyLimit(result.error)) {
        return "daily_limit";
      }
      throw new Error(resendFailureMessage(result.error));
    },
    onSuccess: (outcome) => {
      if (outcome === "daily_limit") {
        setDailyLimitReached(true);
        return;
      }
      toast.success(successMessage);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return {
    send: () => mutation.mutate(),
    isSending: mutation.isPending,
    dailyLimitReached,
  };
}

/** No new link can go to `email` until tomorrow; the ones already sent still work. */
export function EmailDailyLimitText({ email }: { email: string }) {
  return (
    <>
      Hoje já mandamos o máximo de e-mails para{" "}
      <strong className="font-medium wrap-anywhere text-foreground">{email}</strong>. Os links que
      mandamos continuam valendo por {CONFIRMATION_LINK_LIFETIME_TEXT}: procure no spam e na aba
      Promoções. Amanhã você pode pedir outro.
    </>
  );
}

/** `EmailDailyLimitText` in the place of a "send again" button, read aloud when it appears. */
export function EmailDailyLimitMessage({
  email,
  className,
}: {
  email: string;
  className?: string;
}) {
  return (
    <output className={cn("block", className)}>
      <EmailDailyLimitText email={email} />
    </output>
  );
}

/** Sends the confirmation link again without a session (the account has none until confirmed). */
export function ResendConfirmationButton({
  email,
  variant,
  size = "default",
  className,
}: {
  email: string;
  variant: "outline" | "link";
  size?: "default" | "lg";
  className?: string;
}) {
  const resend = useResendConfirmation(
    email,
    CONFIRMATION_CALLBACK_URL,
    "Enviamos um novo link. Confira sua caixa de entrada.",
  );
  if (resend.dailyLimitReached) {
    return <EmailDailyLimitMessage email={email} className="text-sm text-muted-foreground" />;
  }
  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      className={className}
      disabled={resend.isSending}
      onClick={resend.send}
    >
      {resend.isSending ? "Enviando…" : "Reenviar e-mail"}
    </Button>
  );
}
