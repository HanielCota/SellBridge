import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ListingAiSlot, ListingAiSummary } from "@/features/listing-ai/draft-summary";

vi.mock("@/features/listing-ai/listing-ai.functions", () => ({
  getListingAiDrafts: vi.fn<() => Promise<never>>(),
  requestListingAiTitle: vi.fn<() => Promise<never>>(),
}));
const { ListingAiTitle } = await import("./listing-ai-title");

const productId = "0b0f5a52-4d6e-4b8e-9a51-6b1d2f3c4e5a";
const SUPPLIER = "Batom hidratante 3,5 g";
const AUTOMATIC = "Batom 3,5 g hidratante para lábios";
const idle: ListingAiSlot = {
  position: 0,
  versions: [],
  running: false,
  attemptsLeft: 3,
  failure: null,
};

function render(title: ListingAiSlot, current: string) {
  const queryClient = new QueryClient();
  const summary: ListingAiSummary = { description: idle, title, photos: [] };
  queryClient.setQueryData(["listing-ai", productId], summary);
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <ListingAiTitle
        productId={productId}
        currentTitle={current}
        supplierTitle={SUPPLIER}
        onUse={() => undefined}
      />
    </QueryClientProvider>,
  );
}

const automatic = {
  draftId: "6a1e2b3c-4d5e-4f60-8a71-92b3c4d5e6f7",
  attempt: 0,
  description: null,
  title: AUTOMATIC,
};

describe("ListingAiTitle", () => {
  it("says the AI title is in use, with the rewrite button and no list for one title", () => {
    const html = render({ ...idle, versions: [automatic] }, AUTOMATIC);

    expect(html).toContain("Em uso: título da IA");
    expect(html).toContain("Reescrever de novo");
    expect(html).not.toContain("Ver os títulos da IA");
  });

  it("lists the AI titles to pick from once she asked for another", () => {
    const rewrite = {
      ...automatic,
      draftId: "7b2f3c4d-5e6f-4a70-9b82-a3c4d5e6f708",
      attempt: 1,
      title: "Outro título",
    };

    const html = render({ ...idle, attemptsLeft: 2, versions: [automatic, rewrite] }, AUTOMATIC);

    expect(html).toContain("Ver os títulos da IA (2)");
    expect(html).toContain("Usar este título");
    expect(html).toContain("Restam 2 tentativas");
  });

  it("says the supplier title is swapped by the AI when it goes out", () => {
    const html = render({ ...idle, running: true }, SUPPLIER);

    expect(html).toContain("A IA troca este título ao publicar");
  });
});
