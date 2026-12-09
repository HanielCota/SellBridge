import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ListingAiSummary } from "@/features/listing-ai/draft-summary";

vi.mock("@/features/listing-ai/listing-ai.functions", () => ({
  getListingAiDrafts: vi.fn<() => Promise<never>>(),
  requestListingAiDescription: vi.fn<() => Promise<never>>(),
  requestListingAiPhoto: vi.fn<() => Promise<never>>(),
  startAutomaticListingAiDrafts: vi.fn<() => Promise<never>>(),
}));
const { ListingAiCard } = await import("./listing-ai-card");

const productId = "0b0f5a52-4d6e-4b8e-9a51-6b1d2f3c4e5a";
const automaticId = "6a1e2b3c-4d5e-4f60-8a71-92b3c4d5e6f7";

function render(
  summary: ListingAiSummary,
  chosen: { position: number; draftId: string }[],
  photoCount = 1,
) {
  const queryClient = new QueryClient();
  queryClient.setQueryData(["listing-ai", productId], summary);
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <ListingAiCard
        productId={productId}
        supplierImages={[
          "https://media.example.com/cover.png",
          ...Array.from(
            { length: photoCount - 1 },
            (_, index) => `https://media.example.com/photo-${index + 1}.png`,
          ),
        ]}
        chosen={chosen}
        onChoose={() => undefined}
        onRunningChange={() => undefined}
      />
    </QueryClientProvider>,
  );
}

const idle = { position: 0, versions: [], running: false, attemptsLeft: 3, failure: null };

describe("ListingAiCard", () => {
  it("shows the automatic photo as chosen with the three attempts still left", () => {
    const summary: ListingAiSummary = {
      description: idle,
      title: idle,
      photos: [
        {
          ...idle,
          versions: [{ draftId: automaticId, attempt: 0, description: null, title: null }],
        },
      ],
    };

    const html = render(summary, [{ position: 0, draftId: automaticId }]);

    expect(html).toContain(`src="/api/publicacao/fotos-ia/${automaticId}"`);
    expect(html).toContain(`aria-label="Ver IA em tela cheia"`);
    expect(html).toMatch(/aria-pressed="true"[^>]*>(?:(?!<\/button>).)*Em uso<\/button>/s);
    expect(html).toContain("Restam 3 tentativas");
    expect(html).toContain("Refazer de novo");
    expect(html).not.toContain("Original");
  });

  it("shows each listing photo in the strip with the version in use and opens the cover", () => {
    const summary: ListingAiSummary = {
      description: idle,
      title: idle,
      photos: [
        {
          ...idle,
          versions: [{ draftId: automaticId, attempt: 0, description: null, title: null }],
        },
      ],
    };

    const html = render(summary, [{ position: 0, draftId: automaticId }], 2);

    expect(html).toContain('aria-label="Fotos do anúncio"');
    expect(html).toMatch(/aria-pressed="true" aria-label="Capa: versão da IA"/);
    expect(html).toMatch(/aria-pressed="false" aria-label="Foto 2: foto original"/);
    expect(html).toContain('src="https://media.example.com/photo-1.png"');
    expect(html).toContain('<section aria-label="Capa"');
  });

  it("shows the working message while the automatic photo runs", () => {
    const summary: ListingAiSummary = {
      description: idle,
      title: idle,
      photos: [{ ...idle, running: true }],
    };

    const html = render(summary, []);

    expect(html).toContain("A IA está trabalhando… leva até 1 minuto");
    expect(html).toContain("Restam 3 tentativas");
    expect(html).toContain("Original");
  });
});
