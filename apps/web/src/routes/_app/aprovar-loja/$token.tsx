import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { z } from "zod";
import type { ShopeeAttributeQuestion } from "@sellbridge/marketplaces";
import type { StoreSetupPlan, StoreSetupProfile } from "@sellbridge/shared/developer-api";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { FormErrorAlert, PendingSubmitButton } from "@/components/form/form-feedback";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { errorMessage } from "@/lib/errors";
import {
  approveStoreSetupPlan,
  checkStoreSetupQuestions,
  openStoreSetup,
  requeueStoreSetupProfile,
} from "@/features/store-setups/store-setup.functions";

export const Route = createFileRoute("/_app/aprovar-loja/$token")({
  loader: ({ params }) =>
    z.uuid().safeParse(params.token).success
      ? openStoreSetup({ data: { token: params.token } })
      : null,
  head: () => ({
    meta: [
      { title: "Aprovar plano da Loja Pronta | SellBridge" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: StoreSetupPage,
});

const money = new Intl.NumberFormat("pt-BR", { currency: "BRL", style: "currency" });
const labels = {
  awaiting_approval: "Aguardando aprovação",
  queued: "Na fila",
  completed: "Concluído",
  partial: "Concluído com pendências",
  expired: "Prazo de aprovação vencido",
  failed: "Falhou",
  skipped: "Sem estoque",
} as const;

type Setup = NonNullable<Awaited<ReturnType<typeof openStoreSetup>>>;
type QuestionReview = Awaited<ReturnType<typeof checkStoreSetupQuestions>>;
type ApprovalData = Omit<Parameters<typeof approveStoreSetupPlan>[0]["data"], "token">;

function ProductPlan({
  product,
  status,
}: {
  product: StoreSetupPlan["products"][number];
  status?: string | undefined;
}) {
  return (
    <li className="grid gap-2 rounded-lg border p-4">
      <h2 className="font-semibold">{product.title}</h2>
      <p>{money.format(product.priceCents / 100)}</p>
      <p className="whitespace-pre-wrap break-words">{product.description}</p>
      {product.shopeeAttributeAnswers?.length ? (
        <details>
          <summary>Atributos enviados à Shopee</summary>
          <ul className="mt-2 grid gap-1">
            {product.shopeeAttributeAnswers.map(({ attributeId, text, valueId }) => (
              <li key={attributeId}>
                Atributo {attributeId} · {text ?? `Opção ${valueId}`}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {status && <p>{status}</p>}
    </li>
  );
}

function ProfilePlan({
  token,
  profile,
  result,
}: {
  token: string;
  profile: StoreSetupProfile;
  result: Setup["result"]["profile"];
}) {
  const router = useRouter();
  const retry = useMutation({
    mutationFn: async () => requeueStoreSetupProfile({ data: { token } }),
    onSuccess: async () => router.invalidate(),
  });
  const superseded = result?.code === "profile_superseded";
  return (
    <section className="grid gap-2 rounded-lg border p-4">
      <h2 className="font-semibold">Alterações no perfil da loja</h2>
      {profile.name && <p>Nome da loja · {profile.name}</p>}
      {profile.description && (
        <p className="whitespace-pre-wrap break-words">{profile.description}</p>
      )}
      {profile.logo && (
        <img
          className="size-24 rounded object-contain"
          width={96}
          height={96}
          src={`data:${profile.logo.mime};base64,${profile.logo.base64}`}
          alt="Logo proposto para a loja"
        />
      )}
      {result && result.status !== "awaiting_approval" && <p>{labels[result.status]}</p>}
      {superseded && <p>Há um pedido mais recente para o perfil desta loja.</p>}
      {result?.status === "failed" && !superseded && (
        <Button
          type="button"
          disabled={retry.isPending}
          aria-busy={retry.isPending}
          variant="outline"
          className="disabled:pointer-events-auto"
          onClick={() => retry.mutate()}
        >
          {retry.isPending ? "Atualizando perfil…" : "Tentar atualizar o perfil novamente"}
        </Button>
      )}
      <FormErrorAlert message={retry.error ? errorMessage(retry.error) : null} />
    </section>
  );
}

function useRequiredSelectFeedback(name: string, descriptionId: string | undefined) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [invalid, setInvalid] = useState(false);
  const errorId = `${name}-error`;
  const describedBy = [invalid ? errorId : undefined, descriptionId]
    .filter((id): id is string => id !== undefined)
    .join(" ");

  function showRequiredError(event: FormEvent<HTMLDivElement>) {
    const field = event.target;
    if (!(field instanceof HTMLSelectElement) || !field.validity.valueMissing) return;

    // Radix uses a hidden select for form validation. Focus its visible trigger instead.
    event.preventDefault();
    if (field.form?.querySelector(":is(input, select):invalid") === field) {
      flushSync(() => setInvalid(true));
      triggerRef.current?.focus();
      return;
    }
    setInvalid(true);
  }

  return {
    triggerRef,
    invalid,
    errorId,
    describedBy,
    showRequiredError,
    clearRequiredError: () => setInvalid(false),
  };
}

type SetupSelectProps = {
  name: string;
  placeholder: string;
  options: readonly { value: string; label: string }[];
  defaultValue: string;
  descriptionId?: string | undefined;
  disabled?: boolean;
  onValueChange?: (value: string) => void;
};

function SetupSelect({
  name,
  placeholder,
  options,
  defaultValue,
  descriptionId,
  disabled = false,
  onValueChange,
}: SetupSelectProps) {
  const { triggerRef, invalid, errorId, describedBy, showRequiredError, clearRequiredError } =
    useRequiredSelectFeedback(name, descriptionId);

  return (
    <div className="grid min-w-0 gap-2" onInvalid={showRequiredError}>
      <Select
        name={name}
        defaultValue={defaultValue}
        required
        disabled={disabled}
        onValueChange={(value) => {
          clearRequiredError();
          onValueChange?.(value);
        }}
      >
        <SelectTrigger
          ref={triggerRef}
          id={name}
          className="w-full min-w-0"
          aria-invalid={invalid}
          aria-describedby={describedBy || undefined}
        >
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent
          position="popper"
          align="start"
          className="max-h-[min(20rem,var(--radix-select-content-available-height))] w-(--radix-select-trigger-width)"
        >
          <SelectGroup>
            {options.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      {invalid && (
        <p id={errorId} className="text-footnote text-destructive">
          {placeholder}.
        </p>
      )}
    </div>
  );
}

function AttributeField({ field, question }: { field: string; question: ShopeeAttributeQuestion }) {
  const hasSuggestion = question.suggestedText !== null || question.suggestedValueId !== null;
  const descriptionId = hasSuggestion ? `${field}-suggestion` : undefined;
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={field} className="w-fit">
        {question.label}
      </Label>
      {question.kind === "text" ? (
        <Input
          id={field}
          name={field}
          required
          maxLength={100}
          aria-describedby={descriptionId}
          defaultValue={question.suggestedText ?? ""}
        />
      ) : (
        <SetupSelect
          name={field}
          placeholder="Escolha uma opção"
          defaultValue={String(question.suggestedValueId ?? "")}
          descriptionId={descriptionId}
          options={question.options.map(({ valueId, label }) => ({
            value: String(valueId),
            label,
          }))}
        />
      )}
      {descriptionId !== undefined && (
        <p id={descriptionId} className="text-sm text-muted-foreground">
          Confira a resposta sugerida antes de publicar.
        </p>
      )}
    </div>
  );
}

function ProductQuestions({ reviews }: { reviews: QuestionReview }) {
  return reviews
    .filter(({ questions }) => questions.length > 0)
    .map(({ productId, title, questions }) => (
      <fieldset key={productId} className="grid min-w-0 gap-3 rounded-md border p-3">
        <legend className="px-2">Atributos da Shopee · {title}</legend>
        {questions.map((question) => (
          <AttributeField
            key={question.attributeId}
            field={`${productId}-${question.attributeId}`}
            question={question}
          />
        ))}
      </fieldset>
    ));
}

function readAnswers(reviews: QuestionReview, fields: FormData): ApprovalData["products"] {
  return reviews.map(({ productId, questions }) => ({
    productId,
    answers: questions.map((question) => {
      const field = fields.get(`${productId}-${question.attributeId}`);
      const value = typeof field === "string" ? field : "";
      return {
        attributeId: question.attributeId,
        valueId: question.kind === "text" ? null : Number(value),
        text: question.kind === "text" ? value : null,
      };
    }),
  }));
}

function ShopPicker({
  stores,
  disabled,
  onChange,
}: {
  stores: Setup["stores"];
  disabled: boolean;
  onChange: () => void;
}) {
  if (stores.length === 0) {
    return (
      <p>
        Conecte uma loja Shopee e vincule o fornecedor em{" "}
        <Link className="underline" to="/lojas">
          Lojas
        </Link>
        .
      </p>
    );
  }
  return (
    <div className="grid min-w-0 gap-2">
      <Label
        htmlFor="storeId"
        data-disabled={disabled || undefined}
        className="w-fit data-disabled:cursor-not-allowed"
      >
        Loja Shopee
      </Label>
      <SetupSelect
        name="storeId"
        placeholder="Escolha a loja"
        defaultValue=""
        disabled={disabled}
        onValueChange={onChange}
        options={stores.map(({ id, shopName }) => ({ value: id, label: shopName }))}
      />
    </div>
  );
}

function useSetupApproval(token: string) {
  const router = useRouter();
  return useMutation({
    mutationFn: async (data: ApprovalData) => approveStoreSetupPlan({ data: { ...data, token } }),
    onSuccess: async () => router.invalidate(),
  });
}

function useReviewFocus(reviewed: boolean) {
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const form = formRef.current;
    const active = document.activeElement;
    if (reviewed && (active === document.body || form?.contains(active))) {
      form
        ?.querySelector<HTMLElement>(
          'fieldset input, fieldset [role="combobox"], button[type="submit"]',
        )
        ?.focus();
    }
  }, [reviewed]);
  return formRef;
}

function ApprovalForm({
  token,
  stores,
  hasProfile,
}: {
  token: string;
  stores: Setup["stores"];
  hasProfile: boolean;
}) {
  const review = useMutation({
    mutationFn: async (storeId: string) => checkStoreSetupQuestions({ data: { token, storeId } }),
  });
  const approval = useSetupApproval(token);
  const busy = review.isPending || approval.isPending;
  const formRef = useReviewFocus(review.isSuccess);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const storeId = fields.get("storeId");
    if (busy || typeof storeId !== "string" || !storeId) {
      return;
    }
    if (!review.isSuccess || review.variables !== storeId) {
      review.mutate(storeId);
      return;
    }
    approval.mutate({ storeId, products: readAnswers(review.data, fields) });
  }

  return (
    <form ref={formRef} method="post" className="grid gap-3" onSubmit={submit}>
      <ShopPicker
        stores={stores}
        disabled={busy}
        onChange={() => {
          review.reset();
          approval.reset();
        }}
      />
      {review.data && <ProductQuestions reviews={review.data} />}
      <FormErrorAlert message={review.error ? errorMessage(review.error) : null} />
      {review.isSuccess && (
        <p>
          A aprovação autoriza a SellBridge a publicar estes anúncios
          {hasProfile ? " e aplicar as alterações no perfil" : ""} na loja escolhida.
        </p>
      )}
      <FormErrorAlert message={approval.error ? errorMessage(approval.error) : null} />
      <PendingSubmitButton
        isPending={busy}
        disabled={stores.length === 0}
        className="disabled:pointer-events-auto"
        idleLabel={review.isSuccess ? "Aprovar e publicar" : "Conferir atributos da Shopee"}
        pendingLabel={approval.isPending ? "Enviando aprovação…" : "Consultando a Shopee…"}
      />
    </form>
  );
}

function StoreSetupPage() {
  const setup = Route.useLoaderData();
  if (!setup) {
    return (
      <section className="mx-auto grid w-full max-w-3xl justify-items-start gap-4">
        <h1 className="page-title">Link da Loja Pronta indisponível</h1>
        <p className="page-description">
          Confira se você entrou com a conta de revendedor vinculada à Loja Pronta. Se estiver na
          conta certa, solicite um novo link na Loja Pronta.
        </p>
        <Button asChild>
          <Link to="/dashboard">Voltar ao painel</Link>
        </Button>
      </section>
    );
  }
  return <StoreSetupDetails {...setup} />;
}

function StoreSetupDetails({ plan, stores, result, approved }: Setup) {
  const { token } = Route.useParams();
  const router = useRouter();
  const statusRef = useRef<HTMLOutputElement>(null);
  const wasApproved = useRef(approved);

  useEffect(() => {
    const justApproved = approved && !wasApproved.current;
    wasApproved.current = approved;
    if (justApproved && document.activeElement === document.body) statusRef.current?.focus();
  }, [approved]);

  return (
    <section className="mx-auto grid w-full max-w-3xl gap-6">
      <header className="grid gap-1.5">
        <h1 className="page-title">Aprovar plano da Loja Pronta</h1>
        {approved ? (
          <output
            ref={statusRef}
            tabIndex={-1}
            aria-label="Andamento da publicação"
            className="page-description"
          >
            {labels[result.status]}
          </output>
        ) : (
          <p className="page-description">Confira os cinco anúncios e escolha onde publicar.</p>
        )}
      </header>
      <ul className="grid gap-3">
        {plan.products.map((product, index) => {
          const status = result.products[index]?.status;
          return (
            <ProductPlan
              key={product.productId}
              product={product}
              status={approved && status ? labels[status] : undefined}
            />
          );
        })}
      </ul>
      {plan.profile && <ProfilePlan token={token} profile={plan.profile} result={result.profile} />}
      {approved ? (
        <div className="flex flex-wrap gap-3">
          <Button type="button" onClick={() => void router.invalidate()}>
            Atualizar andamento
          </Button>
          <Button asChild variant="outline">
            <Link to="/publicacoes">Ver publicações</Link>
          </Button>
        </div>
      ) : (
        <ApprovalForm token={token} stores={stores} hasProfile={Boolean(plan.profile)} />
      )}
    </section>
  );
}
