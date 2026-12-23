import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ListingAiSlot } from "@/features/listing-ai/draft-summary";

vi.mock("@/features/listing-ai/listing-ai.functions", () => ({
  getListingAiDrafts: vi.fn<() => Promise<never>>(),
}));
const { useAutomaticTitle } = await import("./use-automatic-texts");

const productId = "0b0f5a52-4d6e-4b8e-9a51-6b1d2f3c4e5a";
const supplier = "Batom hidratante 3,5 g";
const idle: ListingAiSlot = {
  position: 0,
  versions: [],
  running: false,
  attemptsLeft: 3,
  failure: null,
};

function Note({ current }: { current: string }) {
  return <p>{useAutomaticTitle(productId, { current, supplier, onUse: () => undefined })}</p>;
}

function noteFor(title: ListingAiSlot, current: string): string {
  const queryClient = new QueryClient();
  queryClient.setQueryData(["listing-ai", productId], { description: idle, title, photos: [] });
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <Note current={current} />
    </QueryClientProvider>,
  );
}

describe("useAutomaticTitle", () => {
  it("says the AI is writing while the supplier's title is still in the field", () => {
    expect(noteFor({ ...idle, running: true }, supplier)).toContain(
      "A IA está escrevendo o título.",
    );
  });

  it("says a supplier title is swapped at publish time when the AI has none yet", () => {
    expect(noteFor({ ...idle, failure: "generation_failed" }, supplier)).toContain(
      "A IA troca este título ao publicar.",
    );
  });

  it("says nothing about a title that is no longer the supplier's", () => {
    expect(noteFor(idle, "Meu batom")).toBe("<p></p>");
  });

  it("promises no swap when the AI is switched off", () => {
    expect(noteFor({ ...idle, failure: "not_configured" }, supplier)).toBe("<p></p>");
  });
});
