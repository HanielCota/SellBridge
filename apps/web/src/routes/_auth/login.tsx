import { emailSchema, internalPathSchema, signInSchema } from "@sellbridge/shared/schemas";
import { useForm, useStore } from "@tanstack/react-form";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import { AuthPageHeader, AuthSubmitButton } from "@/components/auth/auth-page";
import { GoogleSignIn } from "@/components/auth/google-sign-in";
import { liveFieldBindings, submitHandler } from "@/components/form/form-bindings";
import { FloatingPasswordField, FloatingTextField } from "@/components/form/floating-field";
import { InlineFormError } from "@/components/form/inline-form-error";
import { UnconfirmedEmailNotice } from "@/components/auth/unconfirmed-email-notice";
import {
  type ConfirmationLinkOutcome,
  confirmationLinkNotice,
  confirmationLinkOutcomeOf,
  isUnconfirmedEmail,
  NO_RESPONSE,
  signInErrorMessage,
} from "@/features/auth/sign-in-error";
import { accountDeletedNotice } from "@/features/auth/account-deleted-notice";
import {
  CONFIRMATION_PASSWORD_NOTICE,
  CONFIRMATION_TOKEN_HEADER,
} from "@/features/auth/confirmation-landing";
import { forgetAppSession } from "@/features/auth/session.queries";
import { authClient } from "@/lib/auth-client";
import { shareMeta } from "@/lib/share-meta";

const loginSearchSchema = z.object({
  /** Only a path on this site: `//host` or a scheme is dropped, never followed. */
  redirect: internalPathSchema,
  /** Set by Better Auth when a social sign-in fails. */
  error: z.string().optional(),
  /** Set after a successful password reset. */
  senhaRedefinida: z.boolean().optional(),
  /** Set by the e-mail confirmation link, which lands here without opening a session. */
  emailConfirmado: z.boolean().optional(),
  /** The confirmation link's token: the sign-in confirms the e-mail with the password. */
  confirmacao: z.string().optional(),
  /** Set by the account deletion, which ends on this page. */
  contaExcluida: z.boolean().optional(),
});

const LOGIN_DESCRIPTION = "Acesse o SellBridge para acompanhar suas lojas, publicações e vendas.";

const passwordRequiredSchema = signInSchema.shape.password;

export const Route = createFileRoute("/_auth/login")({
  validateSearch: loginSearchSchema,
  head: () => ({
    meta: shareMeta({
      title: "Entrar | SellBridge",
      description: LOGIN_DESCRIPTION,
    }),
  }),
  component: LoginPage,
});

const authLayoutRoute = getRouteApi("/_auth");

interface UnconfirmedEmail {
  readonly email: string;
  readonly outcome: ConfirmationLinkOutcome;
}

/** The link's token goes with the sign-in, which confirms the e-mail once the password is right. */
function confirmationHeaders(token: string | undefined) {
  if (token === undefined) {
    return undefined;
  }
  return { headers: { [CONFIRMATION_TOKEN_HEADER]: token } };
}

function useLoginForm() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const search = Route.useSearch();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [unconfirmedEmail, setUnconfirmedEmail] = useState<UnconfirmedEmail | null>(null);

  const form = useForm({
    defaultValues: { email: "", password: "" },
    validators: { onSubmit: signInSchema },
    onSubmit: async ({ value }) => {
      setSubmitError(null);
      setUnconfirmedEmail(null);
      let result: Awaited<ReturnType<typeof authClient.signIn.email>>;
      try {
        result = await authClient.signIn.email(value, confirmationHeaders(search.confirmacao));
      } catch {
        // The client rejects instead of returning an error when the request never got an answer.
        setSubmitError(signInErrorMessage({ status: NO_RESPONSE }));
        return;
      }
      if (result.error && isUnconfirmedEmail(result.error)) {
        // A notice, not a failure: it says whether the server could send the new link.
        setUnconfirmedEmail({
          email: value.email,
          outcome: confirmationLinkOutcomeOf(result.error),
        });
        return;
      }
      if (result.error) {
        setSubmitError(signInErrorMessage(result.error));
        return;
      }
      forgetAppSession(queryClient);
      await navigate({ to: search.redirect ?? "/dashboard" });
    },
  });

  return {
    form,
    submitError,
    unconfirmedEmail,
    clearSubmitError: () => {
      setSubmitError(null);
      setUnconfirmedEmail(null);
    },
  };
}

type LoginFormApi = ReturnType<typeof useLoginForm>["form"];

interface LoginFieldsProps {
  form: LoginFormApi;
  hasSubmitted: boolean;
  submitError: string | null;
  clearSubmitError: () => void;
}

/** A failed sign-in marks both fields and shows the message under the password. */
function LoginFields({ form, hasSubmitted, submitError, clearSubmitError }: LoginFieldsProps) {
  return (
    <>
      <form.Field name="email" validators={{ onChange: emailSchema, onBlur: emailSchema }}>
        {(field) => {
          const bindings = liveFieldBindings(field, hasSubmitted);
          return (
            <FloatingTextField
              id="email"
              label="E-mail"
              type="email"
              autoComplete="email"
              reserveFootnote
              invalid={submitError !== null}
              {...bindings}
              onValueChange={(value) => {
                clearSubmitError();
                bindings.onValueChange(value);
              }}
            />
          );
        }}
      </form.Field>
      <form.Field
        name="password"
        validators={{ onChange: passwordRequiredSchema, onBlur: passwordRequiredSchema }}
      >
        {(field) => {
          const bindings = liveFieldBindings(field, hasSubmitted);
          return (
            <FloatingPasswordField
              id="password"
              label="Senha"
              autoComplete="current-password"
              reserveFootnote
              {...bindings}
              errors={submitError ? [submitError] : bindings.errors}
              onValueChange={(value) => {
                clearSubmitError();
                bindings.onValueChange(value);
              }}
            />
          );
        }}
      </form.Field>
    </>
  );
}

function LoginForm() {
  const { form, submitError, unconfirmedEmail, clearSubmitError } = useLoginForm();
  const hasSubmitted = useStore(form.store, (state) => state.submissionAttempts > 0);

  return (
    <form noValidate className="grid gap-3" onSubmit={submitHandler(() => form.handleSubmit())}>
      <LoginFields
        form={form}
        hasSubmitted={hasSubmitted}
        submitError={submitError}
        clearSubmitError={clearSubmitError}
      />
      <Link
        to="/esqueci-senha"
        className="-mt-4 -mb-2 inline-flex min-h-11 items-center justify-self-end px-1 text-subhead font-medium text-brand-text underline-offset-4 hover:underline"
      >
        Esqueceu a senha?
      </Link>
      <form.Subscribe selector={(state) => state.isSubmitting}>
        {(isSubmitting) => (
          <AuthSubmitButton isPending={isSubmitting} idleLabel="Entrar" pendingLabel="Entrando…" />
        )}
      </form.Subscribe>
      {unconfirmedEmail === null ? null : (
        <UnconfirmedEmailNotice email={unconfirmedEmail.email} outcome={unconfirmedEmail.outcome} />
      )}
    </form>
  );
}

function LoginNotices() {
  const search = Route.useSearch();
  if (search.confirmacao !== undefined) {
    return (
      <output className="block text-center text-subhead text-brand-text">
        {CONFIRMATION_PASSWORD_NOTICE}
      </output>
    );
  }
  const confirmation = confirmationLinkNotice(search);
  if (confirmation !== null && !confirmation.confirmed) {
    return <InlineFormError message={confirmation.message} />;
  }
  if (confirmation !== null) {
    return (
      <output className="block text-center text-subhead text-brand-text">
        {confirmation.message}
      </output>
    );
  }
  const deleted = accountDeletedNotice(search);
  if (deleted !== null) {
    return <output className="block text-center text-subhead text-brand-text">{deleted}</output>;
  }
  if (search.senhaRedefinida) {
    return (
      <output className="block text-center text-subhead text-brand-text">
        Senha redefinida. Entre com a nova senha.
      </output>
    );
  }
  return (
    <InlineFormError
      message={
        search.error
          ? "Não deu para entrar com o Google. Tente de novo ou entre com e-mail e senha."
          : null
      }
    />
  );
}

function LoginPage() {
  const signInOptions = authLayoutRoute.useLoaderData();
  const search = Route.useSearch();
  return (
    <div className="motion-list space-y-8">
      <AuthPageHeader title="Entrar" description={LOGIN_DESCRIPTION} />
      <LoginNotices />
      <div className="grid gap-5">
        {signInOptions.google ? (
          <GoogleSignIn callbackURL={search.redirect ?? "/dashboard"} />
        ) : null}
        <LoginForm />
      </div>
      <p className="text-center text-subhead text-muted-foreground">
        Não tem conta?{" "}
        <Link
          to="/cadastro"
          search={{ redirect: search.redirect }}
          className="font-medium text-brand-text underline-offset-4 hover:underline"
        >
          Criar conta
        </Link>
      </p>
    </div>
  );
}
