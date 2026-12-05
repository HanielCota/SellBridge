import { queryOptions } from "@tanstack/react-query";
import { getListingShopeeQuestions, getProductShopeeQuestions } from "./shopee-questions.functions";

/** Shopee's answer depends on the title and photo only, so a few minutes of cache is safe. */
const SHOPEE_QUESTIONS_STALE_TIME_IN_MS = 5 * 60 * 1000;

export const productShopeeQuestionsQueryOptions = (input: {
  productId: string;
  storeConnectionId: string;
  title: string;
}) =>
  queryOptions({
    queryKey: ["shopee-questions", "product", input],
    queryFn: () => getProductShopeeQuestions({ data: input }),
    staleTime: SHOPEE_QUESTIONS_STALE_TIME_IN_MS,
    retry: false,
  });

export const listingShopeeQuestionsQueryOptions = (listingId: string) =>
  queryOptions({
    queryKey: ["shopee-questions", "listing", listingId],
    queryFn: () => getListingShopeeQuestions({ data: { listingId } }),
    retry: false,
  });
