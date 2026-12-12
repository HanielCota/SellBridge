import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { ShopeeAttributeAnswer } from "@sellbridge/shared/shopee-attributes";
import {
  shopeeQuestionFieldId,
  answersToSend,
  unansweredQuestions,
} from "@/features/listings/shopee-answers";
import { productShopeeQuestionsQueryOptions } from "@/features/listings/shopee-questions.queries";
import { type ListingStore, type ListingFormValues } from "./listing-form-schema";

/** The first Shopee store chosen: Shopee asks the same questions on every Brazilian shop. */
export function chosenShopeeStore(stores: readonly ListingStore[], selectedIds: readonly string[]) {
  return stores.find((store) => store.marketplace === "shopee" && selectedIds.includes(store.id));
}

/**
 * Stops the publication while a Shopee question is unanswered, showing the field errors and
 * taking the reseller to the first one; otherwise gives the answers to send.
 */
export function useShopeeSubmitCheck(productId: string) {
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
