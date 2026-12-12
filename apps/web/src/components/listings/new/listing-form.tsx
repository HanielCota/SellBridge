import { useStore } from "@tanstack/react-form";
import { ProductHeatTag } from "@/components/catalog/product-heat-tag";
import { ShopeeQuestionsSection } from "@/components/listings/shopee-questions";
import { ListingAiCard } from "@/components/listing-ai/listing-ai-card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useProductMercadoLivreRates } from "@/features/listings/mercado-livre-rates.queries";
import { saleChannelsOf, type SaleChannels } from "@/features/listings/profit";
import { type PublishQueue } from "@/features/listings/use-publish-queue";
import {
  type NewListingData,
  type ListingStore,
  type ListingProduct,
} from "@/features/listings/listing-form-schema";
import { chosenShopeeStore } from "@/features/listings/use-shopee-submit-check";
import { useListingForm, type ListingFormApi } from "@/features/listings/use-listing-form";
import { ListingTextFields } from "./listing-text-fields";
import { ListingPriceStep } from "./listing-price-step";
import { StoreSelection } from "./store-selection";
import { ListingSidebar } from "./listing-sidebar";
import { PublishBar } from "./publish-bar";

export function ListingForm({
  product,
  stores,
  queue,
}: Pick<NewListingData, "product" | "stores"> & { queue: PublishQueue }) {
  const { form, published, submitError, setAiRunning, shopeeErrorsShown } = useListingForm({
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
        published={published}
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
