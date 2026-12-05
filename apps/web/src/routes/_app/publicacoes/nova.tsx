import { ArrowLeftIcon, ShopIcon, UndoLeftIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { formatCents, formatCentsForInput, parseBrlToCents } from "@sellbridge/shared/money";
import {
  LISTING_DESCRIPTION_MAX_LENGTH,
  LISTING_TITLE_MAX_LENGTH,
  listingDescriptionSchema,
  listingPriceCentsSchema,
  listingTitleSchema,
  optionalParameter,
} from "@sellbridge/shared/schemas";
import { useForm, useStore } from "@tanstack/react-form";
import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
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
import {
  estimateProfit,
  isThinMargin,
  marginShortcutPrices,
  type ProductCost,
  type ProfitEstimate,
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

export const Route = createFileRoute("/_app/publicacoes/nova")({
  // A missing or malformed product id (a typed or stale URL) sends the reseller back to pick one.
  validateSearch: z.object({ productId: optionalParameter(z.uuid()) }),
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
        <ListingForm product={product} stores={stores} />
      </div>
    );
  }
  return (
    <>
      <PageHeader back={<ProductBackLink product={product} />} title="Nova publicação" />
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
): ListingFormValues {
  return {
    title: product.title,
    description: product.description,
    price: formatCentsForInput(product.suggestedPriceCents),
    storeConnectionIds: preselectedStores(stores),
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

function useListingForm({ product, stores }: Pick<NewListingData, "product" | "stores">) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [aiRunning, setAiRunning] = useState(false);
  const shopeeCheck = useShopeeSubmitCheck(product.id);
  const stopsAtPriceFloor = usePriceFloorCheck(product);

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
      toast.success(successMessage(created.targetIds.length));
      await queryClient.invalidateQueries({ queryKey: ["listings"] });
      await queryClient.invalidateQueries({ queryKey: ["setup-progress"] });
      await navigate({ to: "/publicacoes" });
    } catch (error) {
      setSubmitError(errorMessage(error));
    }
  }

  const form = useForm({
    defaultValues: defaultListingValues(product, stores),
    validators: { onSubmit: listingFormSchema },
    onSubmit: ({ value }) => submit(value),
  });
  return { form, submitError, setAiRunning, shopeeErrorsShown: shopeeCheck.errorsShown };
}

type ListingFormApi = ReturnType<typeof useListingForm>["form"];

function ListingForm({ product, stores }: Pick<NewListingData, "product" | "stores">) {
  const { form, submitError, setAiRunning, shopeeErrorsShown } = useListingForm({
    product,
    stores,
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
        <form.Subscribe selector={(state) => state.values.price}>
          {(price) => (
            <ProfitSentence
              priceCents={parseBrlToCents(price)}
              product={priced}
              channels={channels}
            />
          )}
        </form.Subscribe>
        <ProductHeatTag unitsSold={product.recentUnitsSold} detailed className="pt-1" />
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid gap-6">
          <ListingFieldsCard
            form={form}
            product={priced}
            stores={stores}
            channels={channels}
            submitError={submitError}
            shopeeErrorsShown={shopeeErrorsShown}
          />
          <ListingAiStep form={form} product={product} onRunningChange={setAiRunning} />
        </div>
        <ListingSidebar form={form} product={priced} channels={channels} ratesSource={live} />
      </div>
      <PublishBar form={form} stores={stores} />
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
        <form.Field name="price">
          {(field) => (
            <PriceField
              product={product}
              channels={channels}
              value={field.state.value}
              errors={field.state.meta.errors}
              onBlur={field.handleBlur}
              onChange={field.handleChange}
            />
          )}
        </form.Field>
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

interface PricePreset {
  key: string;
  label: string;
  priceCents: number;
}

/** The supplier's suggestion first, then the margin presets that land above the cost. */
/** A preset the server would refuse is left out: it would only lead to an error. */
function keepsFloor(product: ListingProduct, schedule: FeeSchedule, channels: SaleChannels) {
  return (preset: PricePreset) =>
    priceFloorProblemOnChannels(preset.priceCents, product, schedule, channels) === null;
}

function pricePresets(
  product: ListingProduct,
  schedule: FeeSchedule,
  channels: SaleChannels,
): PricePreset[] {
  const presets: PricePreset[] = [
    { key: "suggested", label: "Sugerido", priceCents: product.suggestedPriceCents },
  ];
  for (const { marginPercent, priceCents } of marginShortcutPrices(product, schedule, channels)) {
    if (priceCents !== null) {
      presets.push({
        key: `margin-${marginPercent}`,
        label: `Margem ${marginPercent}%`,
        priceCents,
      });
    }
  }
  return presets;
}

/** What a ready-made price means, in the reseller's words. */
function presetHint(preset: PricePreset): string {
  if (preset.key === "suggested") {
    return TERM_HINTS.suggestedPrice;
  }
  return `Preço para sobrar ${preset.label.replace("Margem ", "")} do valor da venda como lucro`;
}

/** Tint behind the margin badge, in step with `profitTone` for its text. */
function marginSurface(estimate: ProfitEstimate): string {
  if (estimate.profitCents < 0) {
    return "bg-destructive/10";
  }
  if (isThinMargin(estimate.marginPercent)) {
    return "bg-amber-500/10";
  }
  return "bg-brand/10";
}

function MarginBadge({ estimate }: { estimate: ProfitEstimate | null }) {
  if (!estimate) {
    return null;
  }
  const isLoss = estimate.profitCents < 0;
  return (
    <span
      className={cn(
        "pointer-events-none absolute top-1/2 right-1.5 -translate-y-1/2 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap tabular-nums transition-colors duration-300",
        marginSurface(estimate),
        profitTone(estimate.profitCents, estimate.marginPercent),
      )}
    >
      {isLoss ? "Prejuízo" : `${wholeMarginPercent(estimate.marginPercent)}% de margem`}
    </span>
  );
}

function PricePresets({
  product,
  channels,
  priceCents,
  onPick,
}: {
  readonly product: ListingProduct;
  readonly channels: SaleChannels;
  readonly priceCents: number | null;
  readonly onPick: (value: string) => void;
}) {
  const schedule = useFeeSchedule();
  return (
    <fieldset className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
      <legend className="sr-only">Preços prontos</legend>
      {pricePresets(product, schedule, channels)
        .filter(keepsFloor(product, schedule, channels))
        .map((preset) => (
          <Hint key={preset.key} label={presetHint(preset)} openOnTap={false}>
            <button
              type="button"
              aria-pressed={priceCents === preset.priceCents}
              onClick={() => onPick(formatCentsForInput(preset.priceCents))}
              className="flex flex-col items-center justify-center rounded-xl bg-muted px-3 py-1.5 text-xs font-medium whitespace-nowrap text-muted-foreground transition-[background-color,color,transform] duration-150 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-[0.97] aria-pressed:bg-selected aria-pressed:text-selected-foreground motion-reduce:active:scale-100 sm:h-9 sm:flex-row sm:gap-1.5 sm:rounded-[0.625rem] sm:py-0"
            >
              {preset.label}
              <span className="font-normal tabular-nums opacity-80">
                {formatCents(preset.priceCents)}
              </span>
            </button>
          </Hint>
        ))}
    </fieldset>
  );
}

/**
 * Under the price: how to fill it in, then what is wrong with it (on a line kept for it). The unit cost stays on screen
 * while the price is wrong, since it is what the reseller needs to fix it.
 */
function PriceFieldNote({
  message,
  costCents,
}: {
  readonly message: string | null;
  readonly costCents: number;
}) {
  return (
    <>
      <p id="price-hint" className="text-xs text-muted-foreground">
        Digite o preço ou toque numa sugestão. Seu custo: {formatCents(costCents)} por unidade.
      </p>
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

/**
 * The profit of the price on screen and the floor the server applies to it, said next to the
 * price while it is typed, not only after "Publicar".
 */
function usePriceCheck(priceCents: number | null, product: ListingProduct, channels: SaleChannels) {
  const schedule = useFeeSchedule();
  const estimate = estimateProfit(priceCents, product, schedule, channels);
  const floorProblem =
    priceCents === null || priceCents <= 0
      ? null
      : priceFloorProblemOnChannels(priceCents, product, schedule, channels);
  return { estimate, floorProblem };
}

/**
 * The price is typed freely; the presets fill it in one tap and the badge inside the field
 * follows whatever is typed, so the margin is always the one of the price on screen.
 */
function PriceField({
  product,
  channels,
  value,
  errors,
  onBlur,
  onChange,
}: {
  readonly product: ListingProduct;
  readonly channels: SaleChannels;
  readonly value: string;
  readonly errors: readonly unknown[];
  readonly onBlur: () => void;
  readonly onChange: (value: string) => void;
}) {
  const priceCents = parseBrlToCents(value);
  const { estimate, floorProblem } = usePriceCheck(priceCents, product, channels);
  const message = firstErrorMessage(errors) ?? floorProblem;
  return (
    <div className="grid gap-2">
      <Label htmlFor="price">Preço de venda</Label>
      <div className="relative">
        <span
          className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-sm text-muted-foreground"
          aria-hidden="true"
        >
          R$
        </span>
        <input
          id="price"
          inputMode="decimal"
          autoComplete="off"
          // "1.000.000,00" plus room for a typo the field can still show and explain.
          maxLength={16}
          value={value}
          onChange={(event) => onChange(event.target.value.replace(/[^\d.,]/g, ""))}
          onBlur={() => {
            const cents = parseBrlToCents(value);
            if (cents !== null && cents > 0) {
              onChange(formatCentsForInput(cents));
            }
            onBlur();
          }}
          aria-invalid={message ? true : undefined}
          aria-describedby={message ? "price-error price-hint" : "price-hint"}
          className="h-12 w-full rounded-xl border border-field-border bg-field pr-36 pl-11 text-lg font-semibold tabular-nums transition-[border-color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20"
        />
        <MarginBadge estimate={estimate} />
      </div>
      <PricePresets
        product={product}
        channels={channels}
        priceCents={priceCents}
        onPick={onChange}
      />
      <PriceFieldNote message={message} costCents={product.costCents} />
    </div>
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

/** Floating pill like the catalog's selection bar: where the ad goes and the one action. */
function PublishBar({
  form,
  stores,
}: {
  readonly form: ListingFormApi;
  readonly stores: readonly ListingStore[];
}) {
  return (
    <form.Subscribe
      selector={(state) => ({
        selectedIds: state.values.storeConnectionIds,
        isSubmitting: state.isSubmitting,
      })}
    >
      {({ selectedIds, isSubmitting }) => {
        const selected = stores.filter((store) => selectedIds.includes(store.id));
        return (
          <section
            aria-label="Publicar"
            className="sticky bottom-0 z-20 -mx-4 flex items-center gap-3 border-t border-border bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:-mx-8 md:px-8"
          >
            <span className="flex shrink-0" aria-hidden="true">
              {selected.slice(0, 3).map((store) => (
                <MarketplaceMark
                  key={store.id}
                  marketplace={store.marketplace}
                  className="-ml-2 size-7 rounded-lg ring-2 ring-background first:ml-0"
                />
              ))}
            </span>
            <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground" aria-live="polite">
              {publishSummary(selected)}
            </p>
            <Hint label={ACTION_ICONS.publish.hint} openOnTap={false}>
              <Button type="submit" disabled={isSubmitting}>
                <Icon icon={PublishIcon} aria-hidden="true" />
                {isSubmitting ? "Enviando…" : publishLabel(selected.length)}
              </Button>
            </Hint>
          </section>
        );
      }}
    </form.Subscribe>
  );
}

function publishLabel(count: number): string {
  return count === 0 ? "Publicar" : `Publicar em ${pluralize(count, "loja", "lojas")}`;
}
