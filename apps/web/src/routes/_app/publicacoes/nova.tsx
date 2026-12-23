import { MAX_BULK_PUBLISH, optionalParameter } from "@sellbridge/shared/schemas";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";
import { newListingQueryOptions } from "@/features/listings/listings.queries";
import { feeScheduleQueryOptions } from "@/features/reports/fee-schedule.queries";
import { prefetchOnServer } from "@/lib/prefetch";
import { FIRST_PUBLISH_STEP, publishStepSchema } from "@/features/listings/publish-steps";
import { usePublishQueue } from "@/features/listings/use-publish-queue";
import { NewListingScreen } from "@/components/listings/new/new-listing-screen";

const MAX_QUEUE_STORES = 50;

export const Route = createFileRoute("/_app/publicacoes/nova")({
  // A missing or malformed product id (a typed or stale URL) sends the reseller back to pick one.
  validateSearch: z.object({
    productId: optionalParameter(z.uuid()),
    // Several products picked in the Catalog, published one at a time: "Produto 2 de 5".
    fila: optionalParameter(z.array(z.uuid()).max(MAX_BULK_PUBLISH)),
    // The stores chosen on the previous product of the queue.
    lojas: optionalParameter(z.array(z.uuid()).max(MAX_QUEUE_STORES)),
    passo: optionalParameter(publishStepSchema),
  }),
  beforeLoad: ({ search }) => {
    if (!search.productId) {
      throw redirect({ to: "/catalogo" });
    }
    return { productId: search.productId };
  },
  loaderDeps: ({ search }) => ({ productId: search.productId }),
  loader: ({ context }) =>
    Promise.all([
      prefetchOnServer(context.queryClient, newListingQueryOptions(context.productId)),
      prefetchOnServer(context.queryClient, feeScheduleQueryOptions),
    ]),
  head: () => ({ meta: [{ title: "Nova publicação | SellBridge" }] }),
  component: NewListingPage,
});
function NewListingPage() {
  const { productId } = Route.useRouteContext();
  const search = Route.useSearch();
  const queue = usePublishQueue(productId, search);
  return (
    <NewListingScreen
      productId={productId}
      queue={queue}
      step={search.passo ?? FIRST_PUBLISH_STEP}
    />
  );
}
