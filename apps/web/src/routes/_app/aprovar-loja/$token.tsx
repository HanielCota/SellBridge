import type { FormEvent } from "react";
import type { ShopeeAttributeQuestion } from "@sellbridge/marketplaces";
import type { StoreSetupPlan, StoreSetupProfile } from "@sellbridge/shared/developer-api";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";
import {
  approveStoreSetupPlan,
  checkStoreSetupQuestions,
  openStoreSetup,
  requeueStoreSetupProfile,
} from "@/features/store-setups/store-setup.functions";

export const Route = createFileRoute("/_app/aprovar-loja/$token")({
  loader: async ({ params }) => openStoreSetup({ data: { token: params.token } }),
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

type Setup = Awaited<ReturnType<typeof openStoreSetup>>;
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
          variant="outline"
          onClick={() => retry.mutate()}
        >
          Tentar atualizar o perfil novamente
        </Button>
      )}
      {retry.error && <p role="alert">{errorMessage(retry.error)}</p>}
    </section>
  );
}

function AttributeField({ field, question }: { field: string; question: ShopeeAttributeQuestion }) {
  const className = "h-10 rounded-md border bg-background px-3";
  return (
    <label className="grid gap-1">
      {question.label}
      {question.kind === "text" ? (
        <input
          name={field}
          required
          maxLength={100}
          className={className}
          defaultValue={question.suggestedText ?? ""}
        />
      ) : (
        <select
          name={field}
          required
          defaultValue={question.suggestedValueId ?? ""}
          className={className}
        >
          <option value="" disabled>
            Escolha uma opção
          </option>
          {question.options.map(({ valueId, label }) => (
            <option key={valueId} value={valueId}>
              {label}
            </option>
          ))}
        </select>
      )}
      {(question.suggestedText !== null || question.suggestedValueId !== null) && (
        <span className="text-sm text-muted-foreground">
          Confira a resposta sugerida antes de publicar.
        </span>
      )}
    </label>
  );
}

function ProductQuestions({ reviews }: { reviews: QuestionReview }) {
  return reviews
    .filter(({ questions }) => questions.length > 0)
    .map(({ productId, title, questions }) => (
      <fieldset key={productId} className="grid gap-3 rounded-md border p-3">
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
    <label className="grid gap-1 font-medium">
      Loja Shopee
      <select
        name="storeId"
        className="h-10 rounded-md border bg-background px-3"
        required
        defaultValue=""
        disabled={disabled}
        onChange={onChange}
      >
        <option value="" disabled>
          Escolha a loja
        </option>
        {stores.map(({ id, shopName }) => (
          <option key={id} value={id}>
            {shopName}
          </option>
        ))}
      </select>
    </label>
  );
}

function useSetupApproval(token: string) {
  const router = useRouter();
  return useMutation({
    mutationFn: async (data: ApprovalData) => approveStoreSetupPlan({ data: { ...data, token } }),
    onSuccess: async () => router.invalidate(),
  });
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
  const actionText = approval.isPending
    ? "Enviando aprovação…"
    : review.isPending
      ? "Consultando a Shopee…"
      : review.isSuccess
        ? "Aprovar e publicar"
        : "Conferir atributos da Shopee";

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
    <form className="grid gap-3" onSubmit={submit}>
      <ShopPicker
        stores={stores}
        disabled={busy}
        onChange={() => {
          review.reset();
          approval.reset();
        }}
      />
      {review.data && <ProductQuestions reviews={review.data} />}
      {review.error && <p role="alert">{errorMessage(review.error)}</p>}
      {review.isSuccess && (
        <p>
          A aprovação autoriza a SellBridge a publicar estes anúncios
          {hasProfile ? " e aplicar as alterações no perfil" : ""} na loja escolhida.
        </p>
      )}
      {approval.error && <p role="alert">{errorMessage(approval.error)}</p>}
      <Button type="submit" disabled={busy || stores.length === 0}>
        {actionText}
      </Button>
    </form>
  );
}

function StoreSetupPage() {
  const { plan, stores, result, approved } = Route.useLoaderData();
  const { token } = Route.useParams();
  const router = useRouter();
  return (
    <section className="mx-auto grid w-full max-w-3xl gap-6">
      <header>
        <h1 className="text-2xl font-semibold">Aprovar plano da Loja Pronta</h1>
        <output className="text-muted-foreground">
          {approved ? labels[result.status] : "Confira os cinco anúncios e escolha onde publicar."}
        </output>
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
