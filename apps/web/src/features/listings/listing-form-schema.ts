import { formatCentsForInput, parseBrlToCents } from "@sellbridge/shared/money";
import {
  listingDescriptionSchema,
  listingPriceCentsSchema,
  listingTitleSchema,
} from "@sellbridge/shared/schemas";
import { z } from "zod";
import type { getNewListingData } from "@/features/listings/listings.functions";
import { type FeeSchedule } from "@sellbridge/shared/fee-model";
import { carriedStores } from "@/features/listings/publish-queue";
import { openingPrice } from "@/features/listings/opening-price";
import { type ProductCost, saleChannelsOf } from "@/features/listings/profit";

export type NewListingData = Awaited<ReturnType<typeof getNewListingData>>;

export const listingFormSchema = z.object({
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
  /** The reseller's own cover, null while the AI one is in use. */
  ownCoverFile: z.string().nullable(),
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
export type ListingProduct = NewListingData["product"] & Pick<ProductCost, "mercadoLivreRates">;
export type ListingStore = NewListingData["stores"][number];
export type ListingFormValues = z.infer<typeof listingFormSchema>;

/** The only store that can still take the product starts ticked; otherwise the reseller picks. */
function preselectedStores(stores: readonly ListingStore[]): string[] {
  const open = stores.filter((store) => !store.listed);
  return open.length === 1 ? open.map((store) => store.id) : [];
}

export function defaultListingValues(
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
    ownCoverFile: null,
    shopeeAnswers: [],
  };
}
