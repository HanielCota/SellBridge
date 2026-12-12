import { parseBrlToCents } from "@sellbridge/shared/money";
import { ListingPreview, ProfitCard } from "@/components/listings/new-listing-cards";
import { aiPhotoPath } from "@/components/listing-ai/listing-ai-card";
import type { RatesSource } from "@/features/listings/mercado-livre-rates-note";
import { type SaleChannels } from "@/features/listings/profit";
import {
  type ListingProduct,
  type ListingFormValues,
} from "@/features/listings/listing-form-schema";
import { type ListingFormApi } from "@/features/listings/use-listing-form";

/** The supplier gallery with the AI photos the reseller picked, as the preview should show it. */
function previewImages(product: ListingProduct, aiPhotos: ListingFormValues["aiPhotos"]) {
  const chosen = new Map(aiPhotos.map(({ position, draftId }) => [position, draftId]));
  return product.imageUrls.map((image, position) => {
    const draftId = chosen.get(position);
    return draftId === undefined ? image : aiPhotoPath(draftId);
  });
}

export function ListingSidebar({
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
