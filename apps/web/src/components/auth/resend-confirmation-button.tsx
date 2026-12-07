import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CONFIRMATION_LINK_LIFETIME_TEXT } from "@/features/auth/confirmation-link";
import {
  CONFIRMATION_CALLBACK_URL,
  isEmailDailyLimit,
  resendFailureMessage,
} from "@/features/auth/sign-in-error";
import { RESEND_WAIT_IN_MS, resendButtonLabel, secondsUntil } from "@/features/auth/resend-wait";
import { authClient } from "@/lib/auth-client";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

type ResendOutcome = "sent" | "daily_limit";

const CLOCK_TICK_IN_MS = 1_000;

/** Holds "send again" for a minute after a link went out, with the seconds left to show. */
function useResendWait(justSent: boolean) {
  const [waitUntilInMs, setWaitUntilInMs] = useState<number | null>(() =>
    justSent ? Date.now() + RESEND_WAIT_IN_MS : null,
  );
  const [nowInMs, setNowInMs] = useState(() => Date.now());
  useEffect(() => {
    if (waitUntilInMs === null) {
      return undefined;
    }
    const timer = setInterval(() => {
      const now = Date.now();
      setNowInMs(now);
      if (now >= waitUntilInMs) {
        setWaitUntilInMs(null);
      }
    }, CLOCK_TICK_IN_MS);
    return () => clearInterval(timer);
  }, [waitUntilInMs]);
  return {
    secondsLeft: waitUntilInMs === null ? 0 : secondsUntil(waitUntilInMs, nowInMs),
    startWait: () => {
      const now = Date.now();
      setNowInMs(now);
      setWaitUntilInMs(now + RESEND_WAIT_IN_MS);
    },
  };
}

/**
 * Sends the confirmation link to `email` again; shared by the sign-up, the login and the setup.
 * Once the address got today's most e-mails, `dailyLimitReached` replaces the button with the
 * `EmailDailyLimitMessage`: another tap could not send anything until tomorrow. After each link,
 * and from the start when one `justSent`, the button waits a minute (`secondsLeft`).
 */
export function useResendConfirmation(
  email: string,
  callbackURL: string,
  successMessage: string,
  { justSent = false }: { justSent?: boolean } = {},
) {
  const [dailyLimitReached, setDailyLimitReached] = useState(false);
  const wait = useResendWait(justSent);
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
      wait.startWait();
      toast.success(successMessage);
    },
    onError: (error) => {
      wait.startWait();
      toast.error(errorMessage(error));
    },
  });
  return {
    send: () => mutation.mutate(),
    isSending: mutation.isPending,
    secondsLeft: wait.secondsLeft,
    canSend: !mutation.isPending && wait.secondsLeft === 0,
    label: (idleLabel: string) =>
      resendButtonLabel({
        isSending: mutation.isPending,
        secondsLeft: wait.secondsLeft,
        idleLabel,
      }),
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
  justSent = false,
}: {
  email: string;
  variant: "outline" | "link";
  size?: "default" | "lg";
  className?: string;
  /** A link went out a moment ago, so the button starts by waiting its minute. */
  justSent?: boolean;
}) {
  const resend = useResendConfirmation(
    email,
    CONFIRMATION_CALLBACK_URL,
    "Enviamos um novo link. Confira sua caixa de entrada.",
    { justSent },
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
      disabled={!resend.canSend}
      onClick={resend.send}
    >
      {resend.label("Reenviar e-mail")}
    </Button>
  );
}
