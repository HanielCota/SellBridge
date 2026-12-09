import { ArrowLeftIcon, ShopIcon, UndoLeftIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { formatCents, formatCentsForInput, parseBrlToCents } from "@sellbridge/shared/money";
import {
  LISTING_DESCRIPTION_MAX_LENGTH,
  LISTING_TITLE_MAX_LENGTH,
  listingDescriptionSchema,
  listingPriceCentsSchema,
  listingTitleSchema,
  MAX_BULK_PUBLISH,
  optionalParameter,
} from "@sellbridge/shared/schemas";
import { useForm, useStore } from "@tanstack/react-form";
import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { ToneStatus } from "@/components/data/tone-status";
import { firstErrorMessage, TextField } from "@/components/form/form-field";
import { EmojiFreeTextareaField } from "@/components/form/emoji-free-textarea-field";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { PageHeader } from "@/components/layout/page-header";
import { ProductHeatTag } from "@/components/catalog/product-heat-tag";
import { ListingPreview, ProfitCard } from "@/components/listings/new-listing-cards";
import {
  ShopeeQuestionsSection,
  shopeeQuestionFieldId,
} from "@/components/listings/shopee-questions";
import type { ShopeeAttributeAnswer } from "@sellbridge/shared/shopee-attributes";
import { answersToSend, unansweredQuestions } from "@/features/listings/shopee-answers";
import { productShopeeQuestionsQueryOptions } from "@/features/listings/shopee-questions.queries";
import { aiPhotoPath, ListingAiCard } from "@/components/listing-ai/listing-ai-card";
import { ListingAiDescription } from "@/components/listing-ai/listing-ai-description";
import { ListingAiTitle } from "@/components/listing-ai/listing-ai-title";
import { profitTone } from "@/components/listings/profit-split";
import { MarketplaceMark } from "@/components/stores/marketplace-mark";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { createListing, getNewListingData } from "@/features/listings/listings.functions";
import { newListingQueryOptions } from "@/features/listings/listings.queries";
import {
  productMercadoLivreRatesQueryOptions,
  useProductMercadoLivreRates,
} from "@/features/listings/mercado-livre-rates.queries";
import type { RatesSource } from "@/features/listings/mercado-livre-rates-note";
import { type FeeSchedule, priceFloorProblemOnChannels } from "@sellbridge/shared/fee-model";
import { carriedStores, type QueueStep, queueStep } from "@/features/listings/publish-queue";
import {
  OPENING_MARGIN_PERCENT,
  openingPrice,
  type PriceChoice,
  type PriceOption,
  readyPrices,
} from "@/features/listings/opening-price";
import {
  estimateProfit,
  type ProductCost,
  saleChannelsOf,
  type SaleChannels,
  wholeMarginPercent,
} from "@/features/listings/profit";
import { feeScheduleQueryOptions, useFeeSchedule } from "@/features/reports/fee-schedule.queries";
import { errorMessage } from "@/lib/errors";
import { prefetchOnServer } from "@/lib/prefetch";
import { cn } from "@/lib/utils";
import { ACTION_ICONS, TERM_HINTS } from "@/components/icons/action-icons";
import { Hint, HintedText } from "@/components/ui/hint";

const MAX_QUEUE_STORES = 50;

export const Route = createFileRoute("/_app/publicacoes/nova")({
  // A missing or malformed product id (a typed or stale URL) sends the reseller back to pick one.
  validateSearch: z.object({
    productId: optionalParameter(z.uuid()),
    // Several products picked in the Catalog, published one at a time: "Produto 2 de 5".
    fila: optionalParameter(z.array(z.uuid()).max(MAX_BULK_PUBLISH)),
    // The stores chosen on the previous product of the queue.
    lojas: optionalParameter(z.array(z.uuid()).max(MAX_QUEUE_STORES)),
  }),
  beforeLoad: ({ search }) => {
    if (!search.productId) {
      throw redirect({ to: "/catalogo" });
    }
    return { productId: search.productId };
  },
  loaderDeps: ({ search }) => ({ productId: search.productId }),
  loader: ({ context }) =>
    Promise.all([
      prefetchOnServer(context.queryClient, newListingQueryOptions(context.productId)),
      prefetchOnServer(context.queryClient, feeScheduleQueryOptions),
    ]),
  head: () => ({ meta: [{ title: "Nova publicação | SellBridge" }] }),
  component: NewListingPage,
});

const PublishIcon = ACTION_ICONS.publish.icon;

/** The queue of products picked together in the Catalog, and the way to the next one. */
function usePublishQueue(productId: string) {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const step = queueStep(search.fila, productId);
  async function goNext(chosenStoreIds?: readonly string[]) {
    if (step === null || step.nextProductId === null) {
      await navigate({ to: "/publicacoes" });
      return;
    }
    await navigate({
      to: "/publicacoes/nova",
      search: {
        productId: step.nextProductId,
        fila: search.fila,
        lojas: chosenStoreIds === undefined ? search.lojas : [...chosenStoreIds],
      },
    });
  }
  return { step, carriedStoreIds: search.lojas, goNext };
}

type PublishQueue = ReturnType<typeof usePublishQueue>;

/** "Produto 2 de 5" and the way past a product she does not want to publish. */
function QueueHeader({ queue }: { queue: PublishQueue }) {
  const { step } = queue;
  if (step === null) {
    return null;
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm font-medium" aria-live="polite">
        Produto {step.position} de {step.total}
      </p>
      <Button type="button" variant="outline" size="sm" onClick={() => void queue.goNext()}>
        {step.nextProductId === null ? "Pular e terminar" : "Pular este"}
      </Button>
    </div>
  );
}

function ProductBackLink({
  product,
}: {
  product: Awaited<ReturnType<typeof getNewListingData>>["product"];
}) {
  return (
    <Button asChild variant="ghost" size="sm" className="-ml-3 w-fit">
      {product.catalogKind === "seller" ? (
        // Own products left the seller menu in the MVP; their old listings still open here.
        <Link to="/catalogo">
          <Icon icon={ArrowLeftIcon} aria-hidden="true" />
          Catálogo
        </Link>
      ) : (
        <Link to="/fornecedores/$supplierId" params={{ supplierId: product.supplierId }}>
          <Icon icon={ArrowLeftIcon} aria-hidden="true" />
          {product.supplierName}
        </Link>
      )}
    </Button>
  );
}

function NewListingPage() {
  const { productId } = Route.useRouteContext();
  const query = useQuery(newListingQueryOptions(productId));
  const queue = usePublishQueue(productId);

  if (query.isPending) {
    return (
      <output className="block space-y-4" aria-busy="true" aria-label="Carregando produto">
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-96 rounded-3xl" />
      </output>
    );
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }

  const { product, stores, hasOtherStores, ownProductClosed } = query.data;
  if (ownProductClosed) {
    return (
      <>
        <PageHeader back={<ProductBackLink product={product} />} title="Nova publicação" />
        <OwnProductClosedState />
      </>
    );
  }
  if (stores.length > 0) {
    // The form draws its own title (with the profit line), so the back link sits right above it.
    return (
      <div className="space-y-3">
        <ProductBackLink product={product} />
        <QueueHeader queue={queue} />
        {/* Keyed by product: the next product of a queue opens on a fresh form. */}
        <ListingForm key={product.id} product={product} stores={stores} queue={queue} />
      </div>
    );
  }
  return (
    <>
      <PageHeader back={<ProductBackLink product={product} />} title="Nova publicação" />
      <QueueHeader queue={queue} />
      <NoStoreForProduct product={product} hasOtherStores={hasOtherStores} />
    </>
  );
}

/** No store sells this product's supplier yet: the way to one, instead of the form. */
function NoStoreForProduct({
  product,
  hasOtherStores,
}: {
  product: NewListingData["product"];
  hasOtherStores: boolean;
}) {
  return (
    <EmptyState
      icon={ShopIcon}
      title={
        hasOtherStores
          ? `Nenhuma loja vende ${product.supplierName}`
          : "Conecte uma loja antes de publicar"
      }
      description={
        hasOtherStores
          ? "Adicione este fornecedor a uma das suas lojas, ou conecte uma loja nova para ele."
          : "Você ainda não tem lojas conectadas."
      }
      action={
        <Button asChild>
          <Link to="/lojas" search={{ fornecedor: product.supplierId }} hash="adicionar-loja">
            {hasOtherStores ? "Escolher a loja" : "Conectar loja"}
          </Link>
        </Button>
      }
    />
  );
}

/** MVP (2026-10-22): an own product opened by URL or an old link is refused before the form. */
function OwnProductClosedState() {
  return (
    <EmptyState
      icon={ShopIcon}
      title="Produtos próprios não podem mais ser publicados"
      description="Agora o SellBridge vende só produtos de fornecedor. Os anúncios que você já tem continuam no ar."
      action={
        <Button asChild>
          <Link to="/catalogo">Ir ao Catálogo</Link>
        </Button>
      }
    />
  );
}

type NewListingData = Awaited<ReturnType<typeof getNewListingData>>;

const listingFormSchema = z.object({
  title: listingTitleSchema,
  description: listingDescriptionSchema,
  price: z
    .string()
    .refine(
      (value) => listingPriceCentsSchema.safeParse(parseBrlToCents(value)).success,
      "Digite um preço entre R$ 0,01 e R$ 1.000.000,00",
    ),
  priceChoice: z.enum(["margin", "suggested", "custom"]),
  storeConnectionIds: z.array(z.string()).min(1, "Escolha pelo menos uma loja"),
  aiPhotos: z.array(z.object({ position: z.number(), draftId: z.string() })),
  shopeeAnswers: z.array(
    z.object({
      attributeId: z.number(),
      valueId: z.number().nullable(),
      text: z.string().nullable(),
      suggested: z.boolean(),
    }),
  ),
});

/** The product as the form prices it: with the stores' own Mercado Livre numbers once read. */
type ListingProduct = NewListingData["product"] & Pick<ProductCost, "mercadoLivreRates">;
type ListingStore = NewListingData["stores"][number];
type ListingFormValues = z.infer<typeof listingFormSchema>;

function pluralize(count: number, one: string, other: string): string {
  return `${count} ${count === 1 ? one : other}`;
}

function successMessage(targetCount: number): string {
  return targetCount > 1
    ? `Publicação enviada para ${targetCount} lojas`
    : "Publicando. Acompanhe em Publicações.";
}

/** The only store that can still take the product starts ticked; otherwise the reseller picks. */
function preselectedStores(stores: readonly ListingStore[]): string[] {
  const open = stores.filter((store) => !store.listed);
  return open.length === 1 ? open.map((store) => store.id) : [];
}

function defaultListingValues(
  product: NewListingData["product"],
  stores: readonly ListingStore[],
  schedule: FeeSchedule,
  carriedStoreIds: readonly string[] | undefined,
): ListingFormValues {
  const open = stores.filter((store) => !store.listed).map((store) => store.id);
  const storeConnectionIds = carriedStores(carriedStoreIds, open) ?? preselectedStores(stores);
  const channels = saleChannelsOf(stores.filter((store) => storeConnectionIds.includes(store.id)));
  const opening = openingPrice(product, schedule, channels);
  return {
    title: product.title,
    description: product.description,
    price: formatCentsForInput(opening.priceCents),
    priceChoice: opening.choice,
    storeConnectionIds,
    aiPhotos: [],
    shopeeAnswers: [],
  };
}

/**
 * The server's own floor and words, on every chosen store's channel, said before the request.
 * The price field already says why, so a price under the floor only takes the reseller there.
 */
function usePriceFloorCheck(product: NewListingData["product"]) {
  const queryClient = useQueryClient();
  const schedule = useFeeSchedule();
  return (priceCents: number, chosen: readonly ListingStore[], selectedIds: string[]) => {
    const live = queryClient.getQueryData(
      productMercadoLivreRatesQueryOptions(product.id, selectedIds).queryKey,
    );
    const floorProblem = priceFloorProblemOnChannels(
      priceCents,
      { ...product, mercadoLivreRates: live?.rates ?? null },
      schedule,
      saleChannelsOf(chosen),
    );
    if (floorProblem === null) {
      return false;
    }
    document.getElementById("price")?.focus();
    return true;
  };
}

function successToast(created: { targetIds: readonly string[] }, step: QueueStep | null): string {
  if (step === null) {
    return successMessage(created.targetIds.length);
  }
  if (step.nextProductId === null) {
    return "Pronto. Acompanhe os produtos em Publicações.";
  }
  return `Publicando. Agora o produto ${step.position + 1} de ${step.total}.`;
}

function useListingForm({
  product,
  stores,
  queue,
}: Pick<NewListingData, "product" | "stores"> & { queue: PublishQueue }) {
  const queryClient = useQueryClient();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [aiRunning, setAiRunning] = useState(false);
  const shopeeCheck = useShopeeSubmitCheck(product.id);
  const stopsAtPriceFloor = usePriceFloorCheck(product);
  const schedule = useFeeSchedule();

  async function submit(value: ListingFormValues) {
    setSubmitError(null);
    // Decision of 01/12: publish only once the AI photo is done, never halfway.
    if (aiRunning) {
      setSubmitError("A IA ainda está criando. Aguarde terminar para publicar.");
      return;
    }
    const priceCents = parseBrlToCents(value.price);
    if (priceCents === null) {
      setSubmitError("Digite o preço assim: 49,90");
      return;
    }
    const chosen = stores.filter((store) => value.storeConnectionIds.includes(store.id));
    if (stopsAtPriceFloor(priceCents, chosen, value.storeConnectionIds)) {
      return;
    }
    const shopee = await shopeeCheck.answersOrStop(chosen, value, setSubmitError);
    if (shopee === null) {
      return;
    }
    try {
      const created = await createListing({
        data: {
          supplierProductId: product.id,
          title: value.title,
          description: value.description,
          priceCents,
          storeConnectionIds: value.storeConnectionIds,
          aiPhotos: value.aiPhotos,
          shopeeAttributeAnswers: shopee.answers,
        },
      });
      toast.success(successToast(created, queue.step));
      await queryClient.invalidateQueries({ queryKey: ["listings"] });
      await queryClient.invalidateQueries({ queryKey: ["setup-progress"] });
      await queue.goNext(value.storeConnectionIds);
    } catch (error) {
      setSubmitError(errorMessage(error));
    }
  }

  const form = useForm({
    defaultValues: defaultListingValues(product, stores, schedule, queue.carriedStoreIds),
    validators: { onSubmit: listingFormSchema },
    onSubmit: ({ value }) => submit(value),
  });
  return { form, submitError, setAiRunning, shopeeErrorsShown: shopeeCheck.errorsShown };
}

type ListingFormApi = ReturnType<typeof useListingForm>["form"];

function ListingForm({
  product,
  stores,
  queue,
}: Pick<NewListingData, "product" | "stores"> & { queue: PublishQueue }) {
  const { form, submitError, setAiRunning, shopeeErrorsShown } = useListingForm({
    product,
    stores,
    queue,
  });
  const selectedIds = useStore(form.store, (state) => state.values.storeConnectionIds);
  const channels = saleChannelsOf(stores.filter((store) => selectedIds.includes(store.id)));
  const live = useProductMercadoLivreRates(product.id, selectedIds);
  const priced = { ...product, mercadoLivreRates: live?.rates ?? null };
  return (
    <form
      noValidate
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <div className="space-y-1">
        <h1 className="page-title">Nova publicação</h1>
        <ProductHeatTag unitsSold={product.recentUnitsSold} detailed className="pt-1" />
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid gap-6">
          <ListingAiStep form={form} product={product} onRunningChange={setAiRunning} />
          <ListingFieldsCard
            form={form}
            product={priced}
            stores={stores}
            channels={channels}
            submitError={submitError}
            shopeeErrorsShown={shopeeErrorsShown}
          />
        </div>
        <ListingSidebar form={form} product={priced} channels={channels} ratesSource={live} />
      </div>
      <PublishBar
        form={form}
        stores={stores}
        product={priced}
        channels={channels}
        hasNext={queue.step !== null && queue.step.nextProductId !== null}
      />
    </form>
  );
}

function ListingAiStep({
  form,
  product,
  onRunningChange,
}: {
  readonly form: ListingFormApi;
  readonly product: NewListingData["product"];
  readonly onRunningChange: (running: boolean) => void;
}) {
  return (
    <form.Subscribe selector={(state) => state.values.aiPhotos}>
      {(aiPhotos) => (
        <ListingAiCard
          productId={product.id}
          supplierImages={product.imageUrls}
          chosen={aiPhotos}
          onChoose={(position, draftId) =>
            form.setFieldValue("aiPhotos", [
              ...aiPhotos.filter((photo) => photo.position !== position),
              ...(draftId === null ? [] : [{ position, draftId }]),
            ])
          }
          onRunningChange={onRunningChange}
        />
      )}
    </form.Subscribe>
  );
}

/** The supplier gallery with the AI photos the reseller picked, as the preview should show it. */
function previewImages(product: ListingProduct, aiPhotos: ListingFormValues["aiPhotos"]) {
  const chosen = new Map(aiPhotos.map(({ position, draftId }) => [position, draftId]));
  return product.imageUrls.map((image, position) => {
    const draftId = chosen.get(position);
    return draftId === undefined ? image : aiPhotoPath(draftId);
  });
}

function Strong({ className, children }: { className?: string; children: ReactNode }) {
  return <span className={cn("font-medium text-foreground", className)}>{children}</span>;
}

/** The dashboard's headline voice for one sale: "Você lucra R$ 45,83 por venda, com 38% de margem." */
function ProfitSentence({
  priceCents,
  product,
  channels,
}: {
  priceCents: number | null;
  product: ProductCost;
  channels: SaleChannels;
}) {
  const estimate = estimateProfit(priceCents, product, useFeeSchedule(), channels);
  if (!estimate) {
    return <p className="text-sm text-muted-foreground">Digite o preço para ver o lucro.</p>;
  }
  if (estimate.profitCents < 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Com esse preço você tem{" "}
        <Strong className="text-destructive">
          prejuízo de {formatCents(-estimate.profitCents)}
        </Strong>{" "}
        por venda.
      </p>
    );
  }
  const tone = profitTone(estimate.profitCents, estimate.marginPercent);
  return (
    <p className="text-sm text-muted-foreground">
      Você lucra <Strong className={tone}>{formatCents(estimate.profitCents)}</Strong> por venda,
      com <Strong className={tone}>{wholeMarginPercent(estimate.marginPercent)}% de margem</Strong>.
    </p>
  );
}

function ListingFieldsCard({
  form,
  product,
  stores,
  channels,
  submitError,
  shopeeErrorsShown,
}: {
  readonly form: ListingFormApi;
  readonly product: ListingProduct;
  readonly stores: readonly ListingStore[];
  readonly channels: SaleChannels;
  readonly submitError: string | null;
  readonly shopeeErrorsShown: boolean;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="section-title">Anúncio</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-5">
        {submitError ? (
          <Alert variant="destructive">
            <AlertDescription>{submitError}</AlertDescription>
          </Alert>
        ) : null}
        <ListingTextFields form={form} product={product} />
        <ListingPriceStep form={form} product={product} channels={channels} />
        <form.Field name="storeConnectionIds">
          {(field) => (
            <StoreSelection
              stores={stores}
              selectedIds={field.state.value}
              errors={field.state.meta.errors}
              onChange={field.handleChange}
            />
          )}
        </form.Field>
        <ShopeeQuestionsStep
          form={form}
          productId={product.id}
          stores={stores}
          showErrors={shopeeErrorsShown}
        />
      </CardContent>
    </Card>
  );
}

function ListingPriceStep({
  form,
  product,
  channels,
}: {
  readonly form: ListingFormApi;
  readonly product: ListingProduct;
  readonly channels: SaleChannels;
}) {
  return (
    <form.Subscribe selector={(state) => state.values.priceChoice}>
      {(priceChoice) => (
        <form.Field name="price">
          {(field) => (
            <PriceField
              product={product}
              channels={channels}
              value={field.state.value}
              choice={priceChoice}
              errors={field.state.meta.errors}
              onBlur={field.handleBlur}
              onChange={field.handleChange}
              onChoiceChange={(next) => form.setFieldValue("priceChoice", next)}
            />
          )}
        </form.Field>
      )}
    </form.Subscribe>
  );
}

/** The first Shopee store chosen: Shopee asks the same questions on every Brazilian shop. */
function chosenShopeeStore(stores: readonly ListingStore[], selectedIds: readonly string[]) {
  return stores.find((store) => store.marketplace === "shopee" && selectedIds.includes(store.id));
}

function ShopeeQuestionsStep({
  form,
  productId,
  stores,
  showErrors,
}: {
  readonly form: ListingFormApi;
  readonly productId: string;
  readonly stores: readonly ListingStore[];
  readonly showErrors: boolean;
}) {
  return (
    <form.Subscribe
      selector={(state) => ({
        title: state.values.title,
        selectedIds: state.values.storeConnectionIds,
        answers: state.values.shopeeAnswers,
      })}
    >
      {({ title, selectedIds, answers }) => {
        const shopee = chosenShopeeStore(stores, selectedIds);
        if (shopee === undefined) {
          return null;
        }
        return (
          <ShopeeQuestionsSection
            productId={productId}
            storeConnectionId={shopee.id}
            title={title}
            answers={answers}
            showErrors={showErrors}
            onChange={(next) => form.setFieldValue("shopeeAnswers", next)}
          />
        );
      }}
    </form.Subscribe>
  );
}

/**
 * Stops the publication while a Shopee question is unanswered, showing the field errors and
 * taking the reseller to the first one; otherwise gives the answers to send.
 */
function useShopeeSubmitCheck(productId: string) {
  const queryClient = useQueryClient();
  const [errorsShown, setErrorsShown] = useState(false);

  async function answersOrStop(
    chosen: readonly ListingStore[],
    value: ListingFormValues,
    setSubmitError: (message: string) => void,
  ) {
    const shopee = await shopeeAnswersAtSubmit(queryClient, productId, chosen, value);
    if (shopee.kind === "ready") {
      return shopee;
    }
    setErrorsShown(true);
    setSubmitError("Responda o que a Shopee pede antes de publicar.");
    document.getElementById(shopee.fieldId)?.focus();
    return null;
  }

  return { errorsShown, answersOrStop };
}

type ShopeeAtSubmit =
  | { readonly kind: "ready"; readonly answers: ShopeeAttributeAnswer[] | undefined }
  | { readonly kind: "unanswered"; readonly fieldId: string };

/**
 * The answers to send with a publication that goes to Shopee, or the first question left
 * unanswered. When Shopee cannot be asked, the section already says so and publishing goes on:
 * a refusal then shows "Completar e publicar" on the card.
 */
async function shopeeAnswersAtSubmit(
  queryClient: QueryClient,
  productId: string,
  chosen: readonly ListingStore[],
  value: ListingFormValues,
): Promise<ShopeeAtSubmit> {
  const shopee = chosenShopeeStore(chosen, value.storeConnectionIds);
  if (shopee === undefined) {
    return { kind: "ready", answers: undefined };
  }
  const options = productShopeeQuestionsQueryOptions({
    productId,
    storeConnectionId: shopee.id,
    title: value.title.trim(),
  });
  try {
    const questions = await queryClient.ensureQueryData(options);
    const [first] = unansweredQuestions(questions, value.shopeeAnswers);
    if (first !== undefined) {
      return {
        kind: "unanswered",
        fieldId: shopeeQuestionFieldId("shopee-question", first.attributeId),
      };
    }
    return { kind: "ready", answers: answersToSend(questions, value.shopeeAnswers) };
  } catch {
    // The server logged why; the section shows the reseller that Shopee could not be asked.
    return { kind: "ready", answers: undefined };
  }
}

/** Small text action beside a field label, such as a character count or "Restaurar original". */
function FieldAside({ children }: { children: ReactNode }) {
  return (
    <span className="absolute top-0 right-0 flex h-5 items-center gap-3 text-xs text-muted-foreground tabular-nums">
      {children}
    </span>
  );
}

/** "42/60", turning red when a supplier's text already arrives over the limit. */
function CharacterCount({ value, max }: { value: string; max: number }) {
  const length = value.trim().length;
  return (
    <HintedText
      label={TERM_HINTS.characterLimit}
      className={cn(length > max && "font-medium text-destructive")}
    >
      {length.toLocaleString("pt-BR")}/{max.toLocaleString("pt-BR")}
    </HintedText>
  );
}

function ListingTextFields({
  form,
  product,
}: {
  readonly form: ListingFormApi;
  readonly product: ListingProduct;
}) {
  return (
    <>
      <form.Field name="title">
        {(field) => (
          <div className="relative">
            <TextField
              id="title"
              label="Título"
              maxLength={LISTING_TITLE_MAX_LENGTH}
              value={field.state.value}
              errors={field.state.meta.errors}
              onBlur={field.handleBlur}
              onValueChange={field.handleChange}
            />
            <FieldAside>
              <CharacterCount value={field.state.value} max={LISTING_TITLE_MAX_LENGTH} />
            </FieldAside>
            <ListingAiTitle
              productId={product.id}
              currentTitle={field.state.value}
              supplierTitle={product.title}
              onUse={field.handleChange}
            />
          </div>
        )}
      </form.Field>
      <ListingDescriptionField form={form} product={product} />
    </>
  );
}

/** The description, with the AI rewrite (automatic text, button, versions) right under it. */
function ListingDescriptionField({
  form,
  product,
}: {
  readonly form: ListingFormApi;
  readonly product: ListingProduct;
}) {
  return (
    <form.Field name="description">
      {(field) => (
        <div>
          <div className="relative">
            <EmojiFreeTextareaField
              id="description"
              label="Descrição"
              rows={4}
              maxLength={LISTING_DESCRIPTION_MAX_LENGTH}
              value={field.state.value}
              errors={field.state.meta.errors}
              onBlur={field.handleBlur}
              onValueChange={field.handleChange}
            />
            <FieldAside>
              {field.state.value === product.description ? null : (
                <button
                  type="button"
                  onClick={() => field.handleChange(product.description)}
                  className="flex items-center gap-1 rounded-md transition-colors outline-none animate-in fade-in hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <Icon icon={UndoLeftIcon} className="size-3.5" aria-hidden="true" />
                  Restaurar original
                </button>
              )}
              <CharacterCount value={field.state.value} max={LISTING_DESCRIPTION_MAX_LENGTH} />
            </FieldAside>
          </div>
          <ListingAiDescription
            productId={product.id}
            currentDescription={field.state.value}
            supplierDescription={product.description}
            onUse={field.handleChange}
          />
        </div>
      )}
    </form.Field>
  );
}

const CHOICE_LABELS: Record<PriceChoice, string> = {
  margin: `Margem ${OPENING_MARGIN_PERCENT}%`,
  suggested: "Sugerido pelo fornecedor",
  custom: "Outro valor",
};

const CHOICE_HINTS: Record<PriceChoice, string> = {
  margin: `Sobram ${OPENING_MARGIN_PERCENT}% da venda para você`,
  suggested: "O preço que o fornecedor recomenda",
  custom: "Digite o seu preço abaixo",
};

/**
 * The profit of the price on screen and the floor the server applies to it, said next to the
 * price while it is typed, not only after "Publicar".
 */
function usePriceCheck(priceCents: number | null, product: ListingProduct, channels: SaleChannels) {
  const schedule = useFeeSchedule();
  const floorProblem =
    priceCents === null || priceCents <= 0
      ? null
      : priceFloorProblemOnChannels(priceCents, product, schedule, channels);
  return { floorProblem };
}

/**
 * A ready price keeps following its rule while chosen: the 30% price moves with the stores'
 * channels and Mercado Livre's own numbers. A rule that no longer fits hands over to typing.
 */
function useFollowChoice({
  options,
  choice,
  value,
  onChange,
  onChoiceChange,
}: {
  readonly options: readonly PriceOption[];
  readonly choice: PriceChoice;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onChoiceChange: (choice: PriceChoice) => void;
}) {
  const followed = options.find((option) => option.choice === choice);
  const followedCents = followed?.priceCents ?? null;
  useEffect(() => {
    if (choice === "custom") {
      return;
    }
    if (followedCents === null) {
      onChoiceChange("custom");
      return;
    }
    if (parseBrlToCents(value) !== followedCents) {
      onChange(formatCentsForInput(followedCents));
    }
  }, [choice, followedCents, value, onChange, onChoiceChange]);
}

function PriceChoiceOption({
  choice,
  priceCents,
  checked,
  onSelect,
}: {
  readonly choice: PriceChoice;
  readonly priceCents: number | null;
  readonly checked: boolean;
  readonly onSelect: () => void;
}) {
  return (
    <Label
      htmlFor={`price-choice-${choice}`}
      className="flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl border border-field-border bg-field px-3 py-2.5 font-normal transition-[border-color,background-color] duration-200 has-checked:border-brand-strong has-checked:bg-brand/5 dark:has-checked:border-brand"
    >
      <input
        type="radio"
        id={`price-choice-${choice}`}
        name="price-choice"
        checked={checked}
        onChange={onSelect}
        className="size-4 shrink-0 accent-brand-strong"
      />
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{CHOICE_LABELS[choice]}</span>
        <span className="block text-xs text-muted-foreground">{CHOICE_HINTS[choice]}</span>
      </span>
      {priceCents === null ? null : (
        <span className="text-sm font-semibold tabular-nums">{formatCents(priceCents)}</span>
      )}
    </Label>
  );
}

/**
 * The one price control: the 30% price (chosen when the screen opens), the supplier's, or a
 * price of her own. The box always shows the price that goes out; typing in it means "Outro
 * valor".
 */
function PriceField({
  product,
  channels,
  value,
  choice,
  errors,
  onBlur,
  onChange,
  onChoiceChange,
}: {
  readonly product: ListingProduct;
  readonly channels: SaleChannels;
  readonly value: string;
  readonly choice: PriceChoice;
  readonly errors: readonly unknown[];
  readonly onBlur: () => void;
  readonly onChange: (value: string) => void;
  readonly onChoiceChange: (choice: PriceChoice) => void;
}) {
  const options = readyPrices(product, useFeeSchedule(), channels);
  useFollowChoice({ options, choice, value, onChange, onChoiceChange });
  const priceCents = parseBrlToCents(value);
  const { floorProblem } = usePriceCheck(priceCents, product, channels);
  const message = firstErrorMessage(errors) ?? floorProblem;
  return (
    <fieldset className="grid gap-3">
      <legend className="mb-3 text-sm font-medium">Preço de venda</legend>
      <PriceChoices options={options} choice={choice} onChoiceChange={onChoiceChange} />
      <PriceInput
        product={product}
        channels={channels}
        value={value}
        message={message}
        onBlur={onBlur}
        onChange={onChange}
        onChoiceChange={onChoiceChange}
      />
    </fieldset>
  );
}

function PriceChoices({
  options,
  choice,
  onChoiceChange,
}: {
  readonly options: readonly PriceOption[];
  readonly choice: PriceChoice;
  readonly onChoiceChange: (choice: PriceChoice) => void;
}) {
  return (
    <div className="grid gap-2">
      {options.map((option) => (
        <PriceChoiceOption
          key={option.choice}
          choice={option.choice}
          priceCents={option.priceCents}
          checked={choice === option.choice}
          onSelect={() => onChoiceChange(option.choice)}
        />
      ))}
      <PriceChoiceOption
        choice="custom"
        priceCents={null}
        checked={choice === "custom"}
        onSelect={() => {
          onChoiceChange("custom");
          document.getElementById("price")?.focus();
        }}
      />
    </div>
  );
}

function CurrencyPrefix() {
  return (
    <span
      className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-sm text-muted-foreground"
      aria-hidden="true"
    >
      R$
    </span>
  );
}

function PriceInput({
  product,
  channels,
  value,
  message,
  onBlur,
  onChange,
  onChoiceChange,
}: {
  readonly product: ListingProduct;
  readonly channels: SaleChannels;
  readonly value: string;
  readonly message: string | null;
  readonly onBlur: () => void;
  readonly onChange: (value: string) => void;
  readonly onChoiceChange: (choice: PriceChoice) => void;
}) {
  const priceCents = parseBrlToCents(value);
  return (
    <div className="grid gap-2">
      <Label htmlFor="price">Seu preço</Label>
      <div className="relative">
        <CurrencyPrefix />
        <input
          id="price"
          inputMode="decimal"
          autoComplete="off"
          // "1.000.000,00" plus room for a typo the field can still show and explain.
          maxLength={16}
          value={value}
          onChange={(event) => {
            onChoiceChange("custom");
            onChange(event.target.value.replace(/[^\d.,]/g, ""));
          }}
          onBlur={() => {
            const cents = parseBrlToCents(value);
            if (cents !== null && cents > 0) {
              onChange(formatCentsForInput(cents));
            }
            onBlur();
          }}
          aria-invalid={message ? true : undefined}
          aria-describedby={
            message ? "price-error price-profit price-hint" : "price-profit price-hint"
          }
          className="h-12 w-full rounded-xl border border-field-border bg-field pr-4 pl-11 text-lg font-semibold tabular-nums transition-[border-color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20"
        />
      </div>
      <PriceFieldNote
        message={message}
        priceCents={priceCents}
        product={product}
        channels={channels}
      />
    </div>
  );
}

/**
 * Under the price: the profit it leaves and the unit cost, then what is wrong with it (on a
 * line kept for it). The cost stays on screen while the price is wrong, since it is what the
 * reseller needs to fix it.
 */
function PriceFieldNote({
  message,
  priceCents,
  product,
  channels,
}: {
  readonly message: string | null;
  readonly priceCents: number | null;
  readonly product: ListingProduct;
  readonly channels: SaleChannels;
}) {
  return (
    <>
      <div className="space-y-0.5">
        <div id="price-profit">
          <ProfitSentence priceCents={priceCents} product={product} channels={channels} />
        </div>
        <p id="price-hint" className="text-xs text-muted-foreground">
          Seu custo: {formatCents(product.costCents)} por unidade.
        </p>
      </div>
      <div className="min-h-5">
        {message ? (
          <p id="price-error" className="text-sm text-destructive">
            {message}
          </p>
        ) : null}
      </div>
    </>
  );
}

function StoreOption({
  store,
  checked,
  onCheckedChange,
}: {
  readonly store: ListingStore;
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <Label
      htmlFor={`store-${store.id}`}
      className={cn(
        "flex items-center gap-3 rounded-2xl border border-field-border bg-field px-3 py-2.5 font-normal transition-[border-color,background-color] duration-200 has-data-checked:border-brand-strong has-data-checked:bg-brand/5 dark:has-data-checked:border-brand",
        // Only the name greys out: dimming the whole card too would fade the disabled box twice.
        store.listed ? "cursor-not-allowed" : "cursor-pointer",
      )}
    >
      <MarketplaceMark marketplace={store.marketplace} className="size-9 rounded-lg" />
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate font-medium", store.listed && "text-muted-foreground")}>
          {store.shopName}
        </span>
        {store.listed ? <ToneStatus tone="success" label="Já publicado aqui" /> : null}
      </span>
      <Checkbox
        id={`store-${store.id}`}
        checked={checked}
        disabled={store.listed}
        onCheckedChange={(next) => onCheckedChange(next === true)}
      />
    </Label>
  );
}

function StoreSelection({
  stores,
  selectedIds,
  errors,
  onChange,
}: {
  readonly stores: readonly ListingStore[];
  readonly selectedIds: readonly string[];
  readonly errors: readonly unknown[];
  readonly onChange: (storeConnectionIds: string[]) => void;
}) {
  const message = firstErrorMessage(errors);
  const open = stores.filter((store) => !store.listed);
  const allSelected = selectedIds.length === open.length;
  return (
    <fieldset>
      <legend className="float-left mb-3 text-sm font-medium">Publicar em</legend>
      {open.length > 1 ? (
        <button
          type="button"
          onClick={() => onChange(allSelected ? [] : open.map((store) => store.id))}
          className="float-right rounded-md text-xs font-medium text-brand-text transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {allSelected ? "Limpar seleção" : "Marcar todas"}
        </button>
      ) : null}
      <div className="clear-both grid gap-2 sm:grid-cols-2">
        {stores.map((store) => (
          <StoreOption
            key={store.id}
            store={store}
            checked={selectedIds.includes(store.id)}
            onCheckedChange={(on) =>
              onChange(
                on ? [...selectedIds, store.id] : selectedIds.filter((id) => id !== store.id),
              )
            }
          />
        ))}
      </div>
      {open.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          Este produto já está publicado em todas as suas lojas. Para mudar preço ou texto, edite o
          anúncio em Publicações.
        </p>
      ) : null}
      <div className="mt-2 min-h-5">
        {message ? (
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
        ) : null}
      </div>
    </fieldset>
  );
}

function ListingSidebar({
  form,
  product,
  channels,
  ratesSource,
}: {
  readonly form: ListingFormApi;
  readonly product: ListingProduct;
  readonly channels: SaleChannels;
  readonly ratesSource: RatesSource | null;
}) {
  return (
    <div className="space-y-4 lg:sticky lg:top-24 lg:self-start">
      <form.Subscribe
        selector={(state) => ({
          title: state.values.title,
          price: state.values.price,
          aiPhotos: state.values.aiPhotos,
        })}
      >
        {({ title, price, aiPhotos }) => (
          <>
            <ListingPreview
              product={{ ...product, imageUrls: previewImages(product, aiPhotos) }}
              title={title}
              priceCents={parseBrlToCents(price)}
            />
            <ProfitCard
              priceCents={parseBrlToCents(price)}
              product={product}
              channels={channels}
              ratesSource={ratesSource}
            />
          </>
        )}
      </form.Subscribe>
    </div>
  );
}

function publishSummary(selected: readonly ListingStore[]): string {
  const [only] = selected;
  if (selected.length === 1 && only) {
    return `Vai para ${only.shopName}`;
  }
  if (selected.length === 0) {
    return "Escolha pelo menos uma loja";
  }
  return `Vai para ${pluralize(selected.length, "loja", "lojas")}`;
}

/** "Você ganha R$ 12,40 por venda": the profit stays in sight, by the button, while she scrolls. */
function BarProfit({
  priceCents,
  product,
  channels,
}: {
  readonly priceCents: number | null;
  readonly product: ListingProduct;
  readonly channels: SaleChannels;
}) {
  const estimate = estimateProfit(priceCents, product, useFeeSchedule(), channels);
  if (estimate === null) {
    return <span className="block truncate text-sm font-medium">Digite o preço</span>;
  }
  if (estimate.profitCents < 0) {
    return (
      <span className="block truncate text-sm font-medium text-destructive">
        Prejuízo de {formatCents(-estimate.profitCents)} por venda
      </span>
    );
  }
  return (
    <span className="block truncate text-sm font-medium">
      Você ganha{" "}
      <span className={profitTone(estimate.profitCents, estimate.marginPercent)}>
        {formatCents(estimate.profitCents)}
      </span>{" "}
      por venda
    </span>
  );
}

function StoreMarks({ selected }: { selected: readonly ListingStore[] }) {
  return (
    <span className="hidden shrink-0 sm:flex" aria-hidden="true">
      {selected.slice(0, 3).map((store) => (
        <MarketplaceMark
          key={store.id}
          marketplace={store.marketplace}
          className="-ml-2 size-7 rounded-lg ring-2 ring-background first:ml-0"
        />
      ))}
    </span>
  );
}

/** Sticky bar at the bottom: what she earns, where the ad goes and the one action. */
function PublishBar({
  form,
  stores,
  product,
  channels,
  hasNext,
}: {
  readonly form: ListingFormApi;
  readonly stores: readonly ListingStore[];
  readonly product: ListingProduct;
  readonly channels: SaleChannels;
  /** In a queue with products left: the button says it moves on. */
  readonly hasNext: boolean;
}) {
  return (
    <form.Subscribe
      selector={(state) => ({
        selectedIds: state.values.storeConnectionIds,
        isSubmitting: state.isSubmitting,
        price: state.values.price,
      })}
    >
      {({ selectedIds, isSubmitting, price }) => {
        const selected = stores.filter((store) => selectedIds.includes(store.id));
        return (
          <section
            aria-label="Publicar"
            className="sticky bottom-0 z-20 -mx-4 flex items-center gap-3 border-t border-border bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:-mx-8 md:px-8"
          >
            <StoreMarks selected={selected} />
            <p className="min-w-0 flex-1" aria-live="polite">
              <BarProfit
                priceCents={parseBrlToCents(price)}
                product={product}
                channels={channels}
              />
              <span className="block truncate text-xs text-muted-foreground">
                {publishSummary(selected)}
              </span>
            </p>
            <Hint label={ACTION_ICONS.publish.hint} openOnTap={false}>
              <Button type="submit" disabled={isSubmitting}>
                <Icon icon={PublishIcon} aria-hidden="true" />
                <PublishButtonLabel
                  isSubmitting={isSubmitting}
                  count={selected.length}
                  hasNext={hasNext}
                />
              </Button>
            </Hint>
          </section>
        );
      }}
    </form.Subscribe>
  );
}

function PublishButtonLabel({
  isSubmitting,
  count,
  hasNext,
}: {
  isSubmitting: boolean;
  count: number;
  hasNext: boolean;
}) {
  if (isSubmitting) {
    return "Enviando…";
  }
  if (hasNext) {
    return (
      <>
        <span className="sm:hidden">Publicar e seguir</span>
        <span className="hidden sm:inline">Publicar e ir para o próximo</span>
      </>
    );
  }
  return (
    <>
      {/* On a phone the short label leaves room for the profit beside it. */}
      <span className="sm:hidden">Publicar</span>
      <span className="hidden sm:inline">{publishLabel(count)}</span>
    </>
  );
}

function publishLabel(count: number): string {
  return count === 0 ? "Publicar" : `Publicar em ${pluralize(count, "loja", "lojas")}`;
}
