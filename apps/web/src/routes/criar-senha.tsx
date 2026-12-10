import {
  internalPathSchema,
  MIN_PASSWORD_LENGTH,
  newPasswordSchema,
} from "@sellbridge/shared/schemas";
import { useForm, useStore } from "@tanstack/react-form";
import { createFileRoute, redirect, useNavigate, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import { AuthPageHeader, AuthSubmitButton } from "@/components/auth/auth-page";
import { AuthShell } from "@/components/auth/auth-shell";
import { liveFieldBindings, submitHandler } from "@/components/form/form-bindings";
import { FloatingPasswordField } from "@/components/form/floating-field";
import { InlineFormError } from "@/components/form/inline-form-error";
import { needsOwnPassword } from "@/features/auth/first-password-gate";
import { createOwnPasswordFn } from "@/features/auth/first-password.functions";
import { confirmationProblem } from "@/features/auth/password-confirmation";
import { getAppSession } from "@/features/auth/session.functions";
import { errorMessage } from "@/lib/errors";

const createPasswordSearchSchema = z.object({ redirect: internalPathSchema });

const createPasswordFormSchema = z
  .object({ password: newPasswordSchema, confirmation: z.string() })
  .superRefine((value, context) => {
    const problem = confirmationProblem(value.password, value.confirmation);
    if (problem !== null) {
      context.addIssue({ code: "custom", path: ["confirmation"], message: problem });
    }
  });

/** Same as Loja Pronta: a student on the provisional password picks her own before anything. */
export const Route = createFileRoute("/criar-senha")({
  validateSearch: createPasswordSearchSchema,
  head: () => ({ meta: [{ title: "Crie sua senha | SellBridge" }] }),
  beforeLoad: async ({ search, location }) => {
    const session = await getAppSession();
    if (!session) {
      throw redirect({ to: "/login", search: { redirect: location.href } });
    }
    if (!needsOwnPassword(session)) {
      throw redirect({ to: search.redirect ?? "/dashboard" });
    }
  },
  component: CreatePasswordPage,
});

function useCreatePasswordForm() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const router = useRouter();
  const [submitError, setSubmitError] = useState<string | null>(null);

  const form = useForm({
    defaultValues: { password: "", confirmation: "" },
    validators: { onSubmit: createPasswordFormSchema },
    onSubmit: async ({ value }) => {
      setSubmitError(null);
      try {
        await createOwnPasswordFn({ data: { password: value.password } });
        await router.invalidate();
        await navigate({ to: search.redirect ?? "/dashboard" });
      } catch (failure) {
        setSubmitError(errorMessage(failure));
      }
    },
  });

  return { form, submitError };
}

function CreatePasswordForm() {
  const { form, submitError } = useCreatePasswordForm();
  const hasSubmitted = useStore(form.store, (state) => state.submissionAttempts > 0);
  return (
    <form noValidate className="grid gap-3" onSubmit={submitHandler(() => form.handleSubmit())}>
      <form.Field
        name="password"
        validators={{ onChange: newPasswordSchema, onBlur: newPasswordSchema }}
      >
        {(field) => (
          <FloatingPasswordField
            id="password"
            label="Nova senha"
            autoComplete="new-password"
            hint={`Mínimo de ${MIN_PASSWORD_LENGTH} caracteres. Não use a senha provisória.`}
            {...liveFieldBindings(field, hasSubmitted)}
          />
        )}
      </form.Field>
      <form.Field
        name="confirmation"
        validators={{
          onChangeListenTo: ["password"],
          onBlur: ({ value, fieldApi }) =>
            confirmationProblem(fieldApi.form.getFieldValue("password"), value) ?? undefined,
          onChange: ({ value, fieldApi }) =>
            value === ""
              ? undefined
              : (confirmationProblem(fieldApi.form.getFieldValue("password"), value) ?? undefined),
        }}
      >
        {(field) => (
          <FloatingPasswordField
            id="confirmation"
            label="Repita a nova senha"
            autoComplete="new-password"
            {...liveFieldBindings(field, hasSubmitted)}
          />
        )}
      </form.Field>
      <form.Subscribe selector={(state) => state.isSubmitting}>
        {(isSubmitting) => (
          <AuthSubmitButton
            isPending={isSubmitting}
            idleLabel="Salvar e continuar"
            pendingLabel="Salvando…"
          />
        )}
      </form.Subscribe>
      <InlineFormError message={submitError} />
    </form>
  );
}

function CreatePasswordPage() {
  return (
    <AuthShell>
      <div className="space-y-8">
        <AuthPageHeader
          title="Crie sua senha"
          description="Sua conta veio com a senha provisória da Loja Pronta. Crie uma senha só sua para entrar no SellBridge. É só desta vez."
        />
        <CreatePasswordForm />
      </div>
    </AuthShell>
  );
}
