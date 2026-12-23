import { useStore } from "@tanstack/react-form";
import { type ReactNode } from "react";
import { ProductHeatTag } from "@/components/catalog/product-heat-tag";
import {
  aiPhotoPath,
  type ListingCover,
  PhotosStep,
  photosStepSubtitle,
  useListingCover,
} from "@/components/listing-ai/photos-step";
import { ShopeeQuestionsSection } from "@/components/listings/shopee-questions";
import { type OwnCover, useOwnCover } from "@/components/own-cover/use-own-cover";
import { Card, CardContent } from "@/components/ui/card";
import { COVER_POSITION } from "@/features/listing-ai/cover";
import {
  type ListingProduct,
  type ListingStore,
  type NewListingData,
} from "@/features/listings/listing-form-schema";
import { useProductMercadoLivreRates } from "@/features/listings/mercado-livre-rates.queries";
import { saleChannelsOf } from "@/features/listings/profit";
import { type PublishStep } from "@/features/listings/publish-steps";
import { type ListingFormApi, useListingForm } from "@/features/listings/use-listing-form";
import { type PublishQueue } from "@/features/listings/use-publish-queue";
import {
  type PublishSteps,
  publishStepTitleId,
  usePublishSteps,
} from "@/features/listings/use-publish-steps";
import { chosenShopeeStore } from "@/features/listings/use-shopee-submit-check";
import { ListingPriceField } from "./price-field";
import { PublishBar } from "./publish-bar";
import { PublishedScreen } from "./published-screen";
import { StepProgress } from "./step-progress";
import { StoreSelection } from "./store-selection";
import { TextStep, textCanGoOut } from "./text-step";

/**
 * One step of the screen. The steps out of view stay mounted: the AI texts and cover keep
 * arriving in their fields, and going back finds everything as it was.
 */
function StepSection({
  step,
  current,
  title,
  subtitle,
  children,
}: {
  readonly step: PublishStep;
  readonly current: PublishStep;
  readonly title: string;
  readonly subtitle: string;
  readonly children: ReactNode;
}) {
  const titleId = publishStepTitleId(step);
  return (
    <section aria-labelledby={titleId} hidden={step !== current} className="space-y-4">
      <div className="space-y-1">
        <h1 id={titleId} tabIndex={-1} className="page-title outline-none">
          {title}
        </h1>
        <p className="text-muted-foreground">{subtitle}</p>
      </div>
      <Card>
        <CardContent>{children}</CardContent>
      </Card>
    </section>
  );
}

/** The cover in the form (`aiPhotos` holds it alone) and what the AI is doing with it. */
function useFormCover(form: ListingFormApi, product: ListingProduct) {
  const aiPhotos = useStore(form.store, (state) => state.values.aiPhotos);
  return useListingCover({
    productId: product.id,
    hasSupplierPhoto: product.imageUrls.length > 0,
    chosenDraftId: aiPhotos.find(({ position }) => position === COVER_POSITION)?.draftId ?? null,
    onChoose: (draftId) => form.setFieldValue("aiPhotos", [{ position: COVER_POSITION, draftId }]),
  });
}

/** "Continuar" and "Publicar" are the form's one submit, so Enter does the same as the button. */
async function advance(form: ListingFormApi, steps: PublishSteps): Promise<void> {
  if (steps.next === null) {
    await form.handleSubmit();
    return;
  }

  if (steps.current === "texto" && !(await textCanGoOut(form))) {
    return;
  }

  await steps.goTo(steps.next);
}

/** The cover the published listing goes out with, or that it still waits for the AI's. */
function publishedCover(cover: ListingCover, own: OwnCover) {
  if (own.source !== null) {
    return { coverSrc: own.source, waitsForAi: false };
  }

  return {
    coverSrc: cover.chosenDraftId === null ? null : aiPhotoPath(cover.chosenDraftId),
    waitsForAi: cover.state === "making" || cover.state === "late",
  };
}

function coverBlockedReason(cover: ListingCover, own: OwnCover): string | null {
  return cover.redoing && own.source === null
    ? "A IA está fazendo outra capa. Espere terminar para publicar."
    : null;
}

export function ListingForm({
  product,
  stores,
  queue,
  step,
  header,
}: Pick<NewListingData, "product" | "stores"> & {
  readonly queue: PublishQueue;
  readonly step: PublishStep;
  /** The way back and the queue's position, gone once the product is published. */
  readonly header: ReactNode;
}) {
  const steps = usePublishSteps(step);
  const { form, published, submitError, shopeeErrorsShown } = useListingForm({
    product,
    stores,
    queue,
    showStep: steps.goTo,
  });
  const cover = useFormCover(form, product);
  const own = useOwnCover(product.id, (file) => form.setFieldValue("ownCoverFile", file));

  if (published !== null) {
    return (
      <PublishedScreen
        stores={stores.filter((store) => published.storeIds.includes(store.id))}
        {...publishedCover(cover, own)}
      />
    );
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void advance(form, steps);
      }}
    >
      <div className="mx-auto max-w-140 space-y-5 pb-6">
        {header}
        <StepProgress current={step} />
        <Steps
          form={form}
          product={product}
          stores={stores}
          step={step}
          cover={cover}
          own={own}
          shopeeErrorsShown={shopeeErrorsShown}
        />
      </div>
      <PublishBar
        form={form}
        steps={steps}
        blockedReason={coverBlockedReason(cover, own)}
        submitError={submitError}
        hasNextProduct={queue.step !== null && queue.step.nextProductId !== null}
      />
    </form>
  );
}

function Steps({
  form,
  product,
  stores,
  step,
  cover,
  own,
  shopeeErrorsShown,
}: Pick<NewListingData, "product" | "stores"> & {
  readonly form: ListingFormApi;
  readonly step: PublishStep;
  readonly cover: ListingCover;
  readonly own: OwnCover;
  readonly shopeeErrorsShown: boolean;
}) {
  return (
    <>
      <StepSection
        step="fotos"
        current={step}
        title="Confira as fotos"
        subtitle={photosStepSubtitle(cover, own)}
      >
        <PhotosStep supplierImages={product.imageUrls} cover={cover} own={own} />
        <div className="mt-4 text-center">
          <ProductHeatTag unitsSold={product.recentUnitsSold} detailed />
        </div>
      </StepSection>
      <StepSection
        step="texto"
        current={step}
        title="Confira o texto"
        subtitle="Você pode mudar o que quiser."
      >
        <TextStep form={form} product={product} />
      </StepSection>
      <StepSection
        step="preco"
        current={step}
        title="Preço e loja"
        subtitle="Este é o último passo."
      >
        <PriceAndStores
          form={form}
          product={product}
          stores={stores}
          shopeeErrorsShown={shopeeErrorsShown}
        />
      </StepSection>
    </>
  );
}

function PriceAndStores({
  form,
  product,
  stores,
  shopeeErrorsShown,
}: Pick<NewListingData, "product" | "stores"> & {
  readonly form: ListingFormApi;
  readonly shopeeErrorsShown: boolean;
}) {
  const selectedIds = useStore(form.store, (state) => state.values.storeConnectionIds);
  const channels = saleChannelsOf(stores.filter((store) => selectedIds.includes(store.id)));
  const live = useProductMercadoLivreRates(product.id, selectedIds);
  return (
    <div className="grid gap-5">
      <ListingPriceField
        form={form}
        product={{ ...product, mercadoLivreRates: live?.rates ?? null }}
        channels={channels}
        ratesSource={live}
      />
      <div className="border-t border-border pt-5">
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
      </div>
      <ShopeeQuestionsStep
        form={form}
        productId={product.id}
        stores={stores}
        showErrors={shopeeErrorsShown}
      />
    </div>
  );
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
