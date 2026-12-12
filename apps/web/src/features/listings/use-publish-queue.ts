import { useNavigate } from "@tanstack/react-router";
import { queueStep } from "@/features/listings/publish-queue";

/** The queue of products picked together in the Catalog, and the way to the next one. */
export function usePublishQueue(
  productId: string,
  search: { fila?: string[] | undefined; lojas?: string[] | undefined },
) {
  const navigate = useNavigate();
  const step = queueStep(search.fila, productId);
  async function goNext(chosenStoreIds?: readonly string[]) {
    if (step === null || step.nextProductId === null) {
      await navigate({ to: "/publicacoes" });
      return;
    }
    await navigate({
      to: "/publicacoes/nova",
      search: {
        productId: step.nextProductId,
        fila: search.fila,
        lojas: chosenStoreIds === undefined ? search.lojas : [...chosenStoreIds],
      },
    });
  }
  return { step, carriedStoreIds: search.lojas, goNext };
}

export type PublishQueue = ReturnType<typeof usePublishQueue>;
