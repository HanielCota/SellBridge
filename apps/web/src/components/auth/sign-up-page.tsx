import {
  emailSchema,
  MIN_PASSWORD_LENGTH,
  nameSchema,
  newPasswordSchema,
  PASSWORD_COMPROMISED_CODE,
  PASSWORD_COMPROMISED_MESSAGE,
  signUpFormSchema,
} from "@sellbridge/shared/schemas";
import type { ProfileKind } from "@sellbridge/shared/profile-kind";
import { ENTRY_BILLING_PLAN, FREE_SALE_LIMIT } from "@sellbridge/shared/billing";
import { formatCents } from "@sellbridge/shared/money";
import { TERMS_VERSION } from "@sellbridge/shared/terms";
import { useForm, useStore } from "@tanstack/react-form";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { AuthPageHeader, AuthSubmitButton } from "@/components/auth/auth-page";
import { GoogleSignIn } from "@/components/auth/google-sign-in";
import { SignUpProfileChoice } from "@/components/auth/sign-up-profile-choice";
import { TermsConsentCheckbox } from "@/components/auth/terms-consent-checkbox";
import { liveFieldBindings, submitHandler } from "@/components/form/form-bindings";
import { FloatingPasswordField, FloatingTextField } from "@/components/form/floating-field";
import { InlineFormError } from "@/components/form/inline-form-error";
import { rememberSignUpProfileFn } from "@/features/auth/sign-up-profile.functions";
import { rememberPendingConfirmation } from "@/features/auth/pending-confirmation";
import { confirmationCallbackUrl, tooManyAttemptsMessage } from "@/features/auth/sign-in-error";
import { authClient } from "@/lib/auth-client";
import { succeedsOrReports } from "@/lib/report-route-error";

const authLayoutRoute = getRouteApi("/_auth");

/** What the page says to each profile; the form fields are the same for both. */
const PAGE_COPY: Record<ProfileKind, { description: string }> = {
  seller: {
    description: "Conecte suas lojas e venda produtos de fornecedores de todo o Brasil.",
  },
  supplier: {
    description: "Cadastre seus produtos uma vez e venda por revendedores de todo o Brasil.",
  },
};

const GENERIC_SIGN_UP_ERROR =
  "Sua conta não foi criada. Confira a internet e toque em Criar conta de novo.";

// No "account already exists" message: the sign-up answers like a new one and the mailbox owner
// is told by e-mail (`onExistingUserSignUp`), so the page never reveals which e-mails exist.
const SIGN_UP_ERRORS: Record<string, string> = {
  PASSWORD_TOO_SHORT: `Use pelo menos ${MIN_PASSWORD_LENGTH} caracteres na senha.`,
  [PASSWORD_COMPROMISED_CODE]: PASSWORD_COMPROMISED_MESSAGE,
};

function signUpErrorMessage(code: string | undefined): string {
  if (!code) {
    return GENERIC_SIGN_UP_ERROR;
  }
  return SIGN_UP_ERRORS[code] ?? GENERIC_SIGN_UP_ERROR;
}

function useSignUpForm(profileKind: ProfileKind, redirect: string | undefined) {
  const navigate = useNavigate();
  const [submitError, setSubmitError] = useState<string | null>(null);

  const form = useForm({
    defaultValues: { name: "", email: "", password: "", acceptedTerms: false },
    validators: { onSubmit: signUpFormSchema },
    onSubmit: async ({ value }) => {
      setSubmitError(null);
      const { acceptedTerms: _acceptedTerms, ...account } = value;
      // The hook that creates the first profile reads the choice from this cookie, the same
      // way a Google sign-up carries it through the redirect (`createProfileForNewUser`).
      const isRemembered = await succeedsOrReports(
        async () => rememberSignUpProfileFn({ data: { kind: profileKind } }),
        "/_auth/cadastro",
      );
      if (!isRemembered) {
        setSubmitError(GENERIC_SIGN_UP_ERROR);
        return;
      }
      // The server stores the ticked box with the account (item 26.a): there is no session yet.
      // `acceptedTermsVersion` is read by the server guard, not a user field the client knows.
      const signUpBody = {
        ...account,
        acceptedTermsVersion: TERMS_VERSION,
        callbackURL: confirmationCallbackUrl(redirect),
      };
      const result = await authClient.signUp.email(signUpBody);
      if (result.error) {
        setSubmitError(
          tooManyAttemptsMessage(result.error) ?? signUpErrorMessage(result.error.code),
        );
        return;
      }
      rememberPendingConfirmation(account.email);
      await navigate({ to: "/confirme-seu-email" });
    },
  });

  return { form, submitError };
}

type SignUpFormApi = ReturnType<typeof useSignUpForm>["form"];

function SignUpFields({ form, hasSubmitted }: { form: SignUpFormApi; hasSubmitted: boolean }) {
  return (
    <>
      <form.Field name="name" validators={{ onChange: nameSchema, onBlur: nameSchema }}>
        {(field) => (
          <FloatingTextField
            id="name"
            label="Nome"
            autoComplete="name"
            reserveFootnote
            {...liveFieldBindings(field, hasSubmitted)}
          />
        )}
      </form.Field>
      <form.Field name="email" validators={{ onChange: emailSchema, onBlur: emailSchema }}>
        {(field) => (
          <FloatingTextField
            id="email"
            label="E-mail"
            type="email"
            autoComplete="email"
            reserveFootnote
            {...liveFieldBindings(field, hasSubmitted)}
          />
        )}
      </form.Field>
      <form.Field
        name="password"
        validators={{ onChange: newPasswordSchema, onBlur: newPasswordSchema }}
      >
        {(field) => (
          <FloatingPasswordField
            id="password"
            label="Senha"
            autoComplete="new-password"
            reserveFootnote
            hint={passwordHint(field.state.value)}
            showStrength
            {...liveFieldBindings(field, hasSubmitted)}
          />
        )}
      </form.Field>
      <form.Field name="acceptedTerms">
        {(field) => (
          <div className="grid gap-1.5">
            <TermsConsentCheckbox
              checked={field.state.value}
              invalid={hasSubmitted && field.state.meta.errors.length > 0}
              onCheckedChange={(checked) => field.handleChange(checked)}
            />
            <InlineFormError
              message={hasSubmitted ? termsErrorMessage(field.state.meta.errors) : null}
              reserveSpace
            />
          </div>
        )}
      </form.Field>
    </>
  );
}

/** The minimum-length hint steps aside once it is met; the strength bars take over from there. */
function passwordHint(password: string): string | undefined {
  if (password.length >= MIN_PASSWORD_LENGTH) {
    return undefined;
  }
  return `Mínimo de ${MIN_PASSWORD_LENGTH} caracteres`;
}

function termsErrorMessage(errors: readonly unknown[]): string | null {
  return errors.length > 0 ? "Marque que você aceita os termos para criar a conta." : null;
}

function SignUpForm({
  profileKind,
  redirect,
}: {
  profileKind: ProfileKind;
  redirect: string | undefined;
}) {
  const { form, submitError } = useSignUpForm(profileKind, redirect);
  const hasSubmitted = useStore(form.store, (state) => state.submissionAttempts > 0);

  return (
    <form noValidate className="grid gap-3" onSubmit={submitHandler(() => form.handleSubmit())}>
      <SignUpFields form={form} hasSubmitted={hasSubmitted} />
      <form.Subscribe selector={(state) => state.isSubmitting}>
        {(isSubmitting) => (
          <AuthSubmitButton
            isPending={isSubmitting}
            idleLabel="Criar conta"
            pendingLabel="Criando conta…"
          />
        )}
      </form.Subscribe>
      <InlineFormError message={submitError} />
    </form>
  );
}

/**
 * `/cadastro` and `/cadastro/fornecedor`: the same page, opened on one profile or the other.
 * `redirect` is where the person goes after confirming the e-mail and signing in (an invite).
 */
export function SignUpPage({
  initialKind,
  redirect,
  hasLojaProntaBenefit = false,
}: {
  initialKind: ProfileKind;
  redirect?: string | undefined;
  hasLojaProntaBenefit?: boolean;
}) {
  const signInOptions = authLayoutRoute.useLoaderData();
  const [profileKind, setProfileKind] = useState<ProfileKind>(initialKind);
  return (
    <div data-auth-wide className="motion-list space-y-8">
      <AuthPageHeader title="Criar conta" description={PAGE_COPY[profileKind].description} />
      <div className="grid gap-5 md:grid-cols-2 md:gap-0">
        <ProfileColumn
          profileKind={profileKind}
          onProfileChange={setProfileKind}
          hasLojaProntaBenefit={hasLojaProntaBenefit}
        />
        <div className="grid content-start gap-5 md:border-l md:border-border md:pl-8">
          <ColumnLabel>Seus dados</ColumnLabel>
          {signInOptions.google ? (
            <GoogleSignIn
              callbackURL={redirect ?? "/dashboard"}
              onBeforeRedirect={async () => {
                await rememberSignUpProfileFn({ data: { kind: profileKind } });
              }}
            />
          ) : null}
          <SignUpForm profileKind={profileKind} redirect={redirect} />
        </div>
      </div>
      <p className="text-center text-subhead text-muted-foreground">
        Já tem conta?{" "}
        <Link
          to="/login"
          search={{ redirect }}
          className="font-medium text-brand-text underline-offset-4 hover:underline"
        >
          Entrar
        </Link>
      </p>
    </div>
  );
}

/** Names each column on wide screens, where they sit side by side; phones read them in order. */
function ColumnLabel({ children }: { children: string }) {
  return (
    <h2 className="hidden text-footnote font-semibold tracking-wide text-muted-foreground uppercase md:block">
      {children}
    </h2>
  );
}

/** The account type and what it costs; beside the form on wide screens, above it on phones. */
function ProfileColumn({
  profileKind,
  onProfileChange,
  hasLojaProntaBenefit,
}: {
  profileKind: ProfileKind;
  onProfileChange: (kind: ProfileKind) => void;
  hasLojaProntaBenefit: boolean;
}) {
  return (
    <div className="grid content-start gap-5 md:pr-8">
      <ColumnLabel>Tipo de conta</ColumnLabel>
      <SignUpProfileChoice value={profileKind} onChange={onProfileChange} />
      {profileKind === "seller" && hasLojaProntaBenefit ? (
        <p className="motion-swap-in rounded-2xl border border-border bg-muted px-4 py-3 text-subhead">
          O plano Essencial está incluído na sua compra da Loja Pronta. Cadastre-se com o mesmo
          e-mail para ativar.
        </p>
      ) : null}
      {profileKind === "seller" && !hasLojaProntaBenefit ? (
        <div className="motion-swap-in space-y-1 rounded-2xl border border-border bg-muted px-4 py-3 text-subhead">
          <p className="font-semibold">Primeiras {FREE_SALE_LIMIT} vendas sem mensalidade</p>
          <p className="text-muted-foreground">
            A partir da {FREE_SALE_LIMIT + 1}ª venda, assine o plano {ENTRY_BILLING_PLAN.name} por{" "}
            {formatCents(ENTRY_BILLING_PLAN.priceCents)} por mês para continuar.
          </p>
        </div>
      ) : null}
    </div>
  );
}
