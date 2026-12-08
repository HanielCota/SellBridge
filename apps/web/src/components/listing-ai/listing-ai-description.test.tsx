import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ListingAiSlot, ListingAiSummary } from "@/features/listing-ai/draft-summary";

vi.mock("@/features/listing-ai/listing-ai.functions", () => ({
  getListingAiDrafts: vi.fn<() => Promise<never>>(),
  requestListingAiDescription: vi.fn<() => Promise<never>>(),
}));
const { ListingAiDescription } = await import("./listing-ai-description");

const productId = "0b0f5a52-4d6e-4b8e-9a51-6b1d2f3c4e5a";
const SUPPLIER = "Batom hidratante com 3,5 g.";
const AUTOMATIC = "Hidratação para os lábios num batom de 3,5 g.";
const idle: ListingAiSlot = {
  position: 0,
  versions: [],
  running: false,
  attemptsLeft: 3,
  failure: null,
};

function render(description: ListingAiSlot, current: string) {
  const queryClient = new QueryClient();
  const summary: ListingAiSummary = { description, title: idle, photos: [] };
  queryClient.setQueryData(["listing-ai", productId], summary);
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <ListingAiDescription
        productId={productId}
        currentDescription={current}
        supplierDescription={SUPPLIER}
        onUse={() => undefined}
      />
    </QueryClientProvider>,
  );
}

describe("ListingAiDescription", () => {
  it("says the automatic AI text is in use and keeps the three attempts", () => {
    const slot = {
      ...idle,
      versions: [
        {
          draftId: "6a1e2b3c-4d5e-4f60-8a71-92b3c4d5e6f7",
          attempt: 0,
          description: AUTOMATIC,
          title: null,
        },
      ],
    };

    const html = render(slot, AUTOMATIC);

    expect(html).toContain("Em uso: texto da IA");
    expect(html).toContain("Restam 3 tentativas");
    expect(html).toContain("Reescrever de novo");
    expect(html).not.toContain("Ver os textos da IA");
  });

  it("lists the AI texts to pick from once there are two", () => {
    const slot = {
      ...idle,
      attemptsLeft: 2,
      versions: [
        {
          draftId: "6a1e2b3c-4d5e-4f60-8a71-92b3c4d5e6f7",
          attempt: 0,
          description: AUTOMATIC,
          title: null,
        },
        {
          draftId: "7b2f3c4d-5e6f-4a70-9b82-a3c4d5e6f708",
          attempt: 1,
          description: "Outro texto.",
          title: null,
        },
      ],
    };

    const html = render(slot, AUTOMATIC);

    expect(html).toContain("Ver os textos da IA (2)");
    expect(html).toContain("✓ Em uso na descrição");
    expect(html).toContain("Usar este texto");
  });

  it("says the supplier text is in use while the AI writes", () => {
    const html = render({ ...idle, running: true }, SUPPLIER);

    expect(html).toContain("Em uso: texto do fornecedor");
    expect(html).toContain("A IA está trabalhando… leva até 1 minuto");
  });

  it("says when the reseller edited the text", () => {
    const html = render(idle, "Meu próprio texto.");

    expect(html).toContain("Em uso: texto editado por você");
    expect(html).toContain("Reescrever com IA");
  });
});
