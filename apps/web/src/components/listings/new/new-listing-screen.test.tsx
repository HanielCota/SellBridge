import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/features/listings/listings.functions", () => ({}));
vi.mock("@tanstack/react-router", () => ({ Link: () => null }));
vi.mock("./listing-form", () => ({ ListingForm: () => <p>o que ela digitou</p> }));
const { NewListingScreen } = await import("./new-listing-screen");

const productId = "0b0f5a52-4d6e-4b8e-9a51-6b1d2f3c4e5a";
const queue = { step: null, carriedStoreIds: undefined, goNext: async () => undefined };

/** The screen after its product was read (or not) and a request then failed. */
function renderAfterFailure(data: unknown): string {
  const queryClient = new QueryClient();
  const query = queryClient.getQueryCache().build(queryClient, {
    queryKey: ["new-listing", productId],
  });
  query.setState({
    data,
    dataUpdatedAt: data === undefined ? 0 : Date.now(),
    status: "error",
    error: new Error("Sem conexão"),
  });
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <NewListingScreen productId={productId} queue={queue} step="fotos" />
    </QueryClientProvider>,
  );
}

describe("NewListingScreen", () => {
  it("keeps the form on screen when a later refresh fails", () => {
    const html = renderAfterFailure({
      product: { id: productId, catalogKind: "supplier" },
      stores: [{ id: "store" }],
      hasOtherStores: false,
      ownProductClosed: false,
    });

    expect(html).toContain("o que ela digitou");
  });
});
