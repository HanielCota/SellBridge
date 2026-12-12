import { finishPublication } from "./finish-publication";
import { parseBrlToCents } from "@sellbridge/shared/money";
import { useForm } from "@tanstack/react-form";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { createListing } from "@/features/listings/listings.functions";
import { type QueueStep } from "@/features/listings/publish-queue";
import { useFeeSchedule } from "@/features/reports/fee-schedule.queries";
import { errorMessage } from "@/lib/errors";
import { type PublishQueue } from "./use-publish-queue";
import {
  type NewListingData,
  listingFormSchema,
  type ListingFormValues,
  defaultListingValues,
} from "./listing-form-schema";
import { usePriceFloorCheck } from "./use-listing-price";
import { useShopeeSubmitCheck } from "./use-shopee-submit-check";

function successMessage(targetCount: number): string {
  return targetCount > 1
    ? `Publicação enviada para ${targetCount} lojas`
    : "Publicando. Acompanhe em Publicações.";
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

function showPublicationOutcome(
  outcome: Awaited<ReturnType<typeof finishPublication>>,
  success: string,
) {
  if (outcome === "navigation_failed") {
    toast.warning("Anúncio criado. Abra Publicações para acompanhar o envio.");
    return;
  }
  if (outcome === "refresh_failed") {
    toast.warning("Anúncio criado. Atualize a página para ver a lista mais recente.");
    return;
  }
  toast.success(success);
}

type ListingFormInput = Pick<NewListingData, "product" | "stores"> & { queue: PublishQueue };

function useListingSubmission({ product, stores, queue }: ListingFormInput) {
  const queryClient = useQueryClient();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [published, setPublished] = useState(false);
  const [aiRunning, setAiRunning] = useState(false);
  const shopeeCheck = useShopeeSubmitCheck(product.id);
  const stopsAtPriceFloor = usePriceFloorCheck(product);

  async function submit(value: ListingFormValues) {
    if (published) return;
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
    let created: Awaited<ReturnType<typeof createListing>>;
    try {
      created = await createListing({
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
    } catch (error) {
      setSubmitError(errorMessage(error));
      return;
    }
    setPublished(true);
    const outcome = await finishPublication(queryClient, () =>
      queue.goNext(value.storeConnectionIds),
    );
    showPublicationOutcome(outcome, successToast(created, queue.step));
  }

  return {
    submit,
    published,
    submitError,
    setAiRunning,
    shopeeErrorsShown: shopeeCheck.errorsShown,
  };
}

export function useListingForm(input: ListingFormInput) {
  const { product, stores, queue } = input;
  const { submit, ...state } = useListingSubmission(input);
  const schedule = useFeeSchedule();
  const form = useForm({
    defaultValues: defaultListingValues(product, stores, schedule, queue.carriedStoreIds),
    validators: { onSubmit: listingFormSchema },
    onSubmit: ({ value }) => submit(value),
  });
  return { form, ...state };
}

export type ListingFormApi = ReturnType<typeof useListingForm>["form"];
