import { formatCentsForInput, parseBrlToCents } from "@sellbridge/shared/money";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { productMercadoLivreRatesQueryOptions } from "@/features/listings/mercado-livre-rates.queries";
import { priceFloorProblemOnChannels } from "@sellbridge/shared/fee-model";
import { type PriceChoice, type PriceOption } from "@/features/listings/opening-price";
import { saleChannelsOf, type SaleChannels } from "@/features/listings/profit";
import { useFeeSchedule } from "@/features/reports/fee-schedule.queries";
import { type NewListingData, type ListingStore, type ListingProduct } from "./listing-form-schema";

/**
 * The server's own floor and words, on every chosen store's channel, said before the request.
 * The price field already says why, so a price under the floor only takes the reseller there.
 */
export function usePriceFloorCheck(product: NewListingData["product"]) {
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

/**
 * The profit of the price on screen and the floor the server applies to it, said next to the
 * price while it is typed, not only after "Publicar".
 */
export function usePriceCheck(
  priceCents: number | null,
  product: ListingProduct,
  channels: SaleChannels,
) {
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
export function useFollowChoice({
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
