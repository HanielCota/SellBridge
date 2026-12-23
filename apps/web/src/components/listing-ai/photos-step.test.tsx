import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { OwnCover } from "@/components/own-cover/use-own-cover";
import type { ListingAiSlot } from "@/features/listing-ai/draft-summary";

vi.mock("@/features/listing-ai/listing-ai.functions", () => ({
  getListingAiDrafts: vi.fn<() => Promise<never>>(),
  requestListingAiCover: vi.fn<() => Promise<never>>(),
  startAutomaticListingAiDrafts: vi.fn<() => Promise<never>>(),
}));
const { PhotosStep, photosStepSubtitle, useListingCover } = await import("./photos-step");

const productId = "0b0f5a52-4d6e-4b8e-9a51-6b1d2f3c4e5a";
const automaticId = "6a1e2b3c-4d5e-4f60-8a71-92b3c4d5e6f7";
const secondId = "7b1e2b3c-4d5e-4f60-8a71-92b3c4d5e6f7";
const supplierImages = [
  "https://media.example.com/cover.png",
  "https://media.example.com/photo-1.png",
];

const idle: ListingAiSlot = {
  position: 0,
  versions: [],
  running: false,
  attemptsLeft: 3,
  failure: null,
};
const automatic = { draftId: automaticId, attempt: 0, description: null, title: null };

const noOwnCover: OwnCover = {
  picker: { element: <></>, pick: () => undefined, adjust: () => undefined },
  source: null,
  wasSent: false,
  chooseOwn: () => undefined,
  chooseAi: () => undefined,
};
const ownSource = "/api/publicacao/foto-propria/tenant/photo.jpg";

interface StepOptions {
  readonly own?: OwnCover;
  readonly images?: readonly string[];
}

function Step({
  chosenDraftId,
  own = noOwnCover,
  images = supplierImages,
}: StepOptions & { chosenDraftId: string | null }) {
  const cover = useListingCover({
    productId,
    hasSupplierPhoto: true,
    chosenDraftId,
    onChoose: () => undefined,
  });
  return (
    <>
      <p>{photosStepSubtitle(cover, own)}</p>
      <PhotosStep supplierImages={images} cover={cover} own={own} />
    </>
  );
}

function render(cover: ListingAiSlot, chosenDraftId: string | null, options: StepOptions = {}) {
  const queryClient = new QueryClient();
  queryClient.setQueryData(["listing-ai", productId], {
    description: idle,
    title: idle,
    photos: [cover],
  });
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <Step chosenDraftId={chosenDraftId} {...options} />
    </QueryClientProvider>,
  );
}

describe("PhotosStep", () => {
  it("shows the AI cover large, with one button to make another", () => {
    const html = render({ ...idle, versions: [automatic] }, automaticId);

    expect(html).toContain(`src="/api/publicacao/fotos-ia/${automaticId}" alt="Capa"`);
    expect(html).toContain("A IA já fez a capa. Se gostou, toque em Continuar.");
    expect(html).toContain("Fazer outra");
    expect(html).not.toContain("Qual capa usar");
  });

  it("keeps the supplier's cover out of sight, since it never goes out", () => {
    const html = render({ ...idle, versions: [automatic] }, automaticId);

    expect(html).not.toContain(supplierImages[0]);
    expect(html).toContain(`src="${supplierImages[1]}"`);
  });

  it("offers the covers made so far, with the one in use pressed", () => {
    const versions = [automatic, { ...automatic, draftId: secondId, attempt: 1 }];

    const html = render({ ...idle, versions, attemptsLeft: 2 }, secondId);

    expect(html).toContain("Qual capa usar");
    expect(html).toMatch(/aria-pressed="false"[^>]*>Capa 1</);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Capa 2</);
  });

  it("says she can go on while the first cover is still being made", () => {
    const html = render({ ...idle, running: true }, null);

    expect(html).toContain("A IA está fazendo a capa… leva até 1 minuto");
    expect(html).toContain("o anúncio vai ao ar sozinho quando ela ficar pronta");
    expect(html).not.toContain("Fazer outra");
  });

  it("offers her own photo beside the AI, which stays the default", () => {
    const html = render({ ...idle, versions: [automatic] }, automaticId);

    expect(html).toContain("Usar minha foto");
    expect(html).not.toContain("Ajustar foto");
    expect(html).not.toContain("Minha foto");
  });

  it("shows her photo as the cover and keeps the way back to the AI one", () => {
    const own = { ...noOwnCover, source: ownSource, wasSent: true };

    const html = render({ ...idle, versions: [automatic] }, automaticId, { own });

    expect(html).toContain(`src="${ownSource}" alt="Capa"`);
    expect(html).toContain("A capa é a sua foto.");
    expect(html).toContain("Ajustar foto");
    expect(html).toContain("Trocar a minha");
    expect(html).toMatch(/aria-pressed="false"[^>]*>Capa da IA</);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Minha foto</);
  });

  it("lets her use her own photo while the AI is still on the first cover", () => {
    expect(render({ ...idle, running: true }, null)).toContain("Usar minha foto");
  });

  it("leaves out the photos past the most a store takes, which never go out", () => {
    const images = Array.from(
      { length: 12 },
      (_, index) => `https://media.example.com/photo-${index}.png`,
    );

    const html = render({ ...idle, versions: [automatic] }, automaticId, { images });

    expect(html).toContain("Foto 9");
    expect(html).not.toContain("Foto 10");
  });

  it("closes the button once the three attempts are used", () => {
    const html = render({ ...idle, versions: [automatic], attemptsLeft: 0 }, automaticId);

    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Fazer outra/s);
    expect(html).toContain("a IA já fez as 3 que podia");
  });
});
