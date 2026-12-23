import { finishPublication } from "./finish-publication";
import { parseBrlToCents } from "@sellbridge/shared/money";
import { useForm, useStore } from "@tanstack/react-form";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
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
import { type PublishStep, stepToFix } from "./publish-steps";
import { failureToShow, type SubmitFailure } from "./submit-failure";
import { useShopeeSubmitCheck } from "./use-shopee-submit-check";

/** Said when the next product of the queue opens; the last one ends on "Pronto!" instead. */
function nextProductToast(step: QueueStep | null): string | null {
  return step === null || step.nextProductId === null
    ? null
    : `Publicando. Agora o produto ${step.position + 1} de ${step.total}.`;
}

function showPublicationOutcome(
  outcome: Awaited<ReturnType<typeof finishPublication>>,
  success: string | null,
) {
  if (outcome === "navigation_failed") {
    toast.warning("Anúncio criado. Abra Publicações para acompanhar o envio.");
    return;
  }
  if (outcome === "refresh_failed") {
    toast.warning("Anúncio criado. Atualize a página para ver a lista mais recente.");
    return;
  }
  if (success !== null) {
    toast.success(success);
  }
}

type ListingFormInput = Pick<NewListingData, "product" | "stores"> & {
  queue: PublishQueue;
  /** Opens the step that holds a field to fix. */
  showStep: (step: PublishStep) => Promise<void>;
};

function useListingSubmission({ product, stores, queue }: Omit<ListingFormInput, "showStep">) {
  const queryClient = useQueryClient();
  const [failure, setFailure] = useState<SubmitFailure | null>(null);
  // Set once the server has the listing: a failed move to the next product must not send it again.
  const sent = useRef(false);
  const [published, setPublished] = useState<{ storeIds: string[] } | null>(null);
  const shopeeCheck = useShopeeSubmitCheck(product.id);
  const stopsAtPriceFloor = usePriceFloorCheck(product);

  async function submit(value: ListingFormValues) {
    if (sent.current) return;
    setFailure(null);
    const refuse = (message: string) => setFailure({ message, values: value });
    const priceCents = parseBrlToCents(value.price);
    if (priceCents === null) {
      refuse("Digite o preço assim: 49,90");
      return;
    }
    const chosen = stores.filter((store) => value.storeConnectionIds.includes(store.id));
    if (stopsAtPriceFloor(priceCents, chosen, value.storeConnectionIds)) {
      return;
    }
    const shopee = await shopeeCheck.answersOrStop(chosen, value, refuse);
    if (shopee === null) {
      return;
    }
    try {
      await createListing({
        data: {
          supplierProductId: product.id,
          title: value.title,
          description: value.description,
          priceCents,
          storeConnectionIds: value.storeConnectionIds,
          aiPhotos: value.aiPhotos,
          ownCoverFile: value.ownCoverFile,
          shopeeAttributeAnswers: shopee.answers,
        },
      });
    } catch (error) {
      refuse(errorMessage(error));
      return;
    }
    sent.current = true;
    const next = nextProductToast(queue.step);
    const outcome = await finishPublication(queryClient, async () => {
      if (next === null) {
        setPublished({ storeIds: value.storeConnectionIds });
        return;
      }
      await queue.goNext(value.storeConnectionIds);
    });
    showPublicationOutcome(outcome, next);
  }

  return {
    submit,
    published,
    failure,
    shopeeErrorsShown: shopeeCheck.errorsShown,
  };
}

export function useListingForm(input: ListingFormInput) {
  const { product, stores, queue, showStep } = input;
  const { submit, failure, ...state } = useListingSubmission(input);
  const schedule = useFeeSchedule();
  const form = useForm({
    defaultValues: defaultListingValues(product, stores, schedule, queue.carriedStoreIds),
    validators: { onSubmit: listingFormSchema },
    onSubmit: ({ value }) => submit(value),
    onSubmitInvalid: ({ value }) => {
      const step = stepToFix(value);
      if (step !== "preco") void showStep(step);
    },
  });
  const submitError = useStore(form.store, ({ values }) => failureToShow(failure, values));
  return { form, submitError, ...state };
}

export type ListingFormApi = ReturnType<typeof useListingForm>["form"];
