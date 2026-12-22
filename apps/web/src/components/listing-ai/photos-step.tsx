import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Icon } from "@/components/icons/icon";
import { RefreshCircleIcon, StarsIcon } from "@/components/icons/solar";
import {
  COVER_POSITION,
  coverState,
  type CoverState,
  coverToChoose,
  MAX_LISTING_PHOTOS,
} from "@/features/listing-ai/cover";
import type { ListingAiSlot } from "@/features/listing-ai/draft-summary";
import {
  requestListingAiCover,
  startAutomaticListingAiDrafts,
} from "@/features/listing-ai/listing-ai.functions";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import {
  AI_FAILURE_TEXTS,
  emptySlot,
  listingAiQueryKey,
  useListingAiSummary,
} from "./listing-ai-query";
import { PhotoStrip } from "./photo-strip";

export function aiPhotoPath(draftId: string): string {
  return `/api/publicacao/fotos-ia/${draftId}`;
}

/**
 * Starts the free automatic cover, title and description once when the screen opens; the server
 * makes a second call (a reload, a double effect) start nothing. A failure keeps the screen as it
 * was, with the button.
 */
function useAutomaticDrafts(productId: string): { settled: boolean } {
  const queryClient = useQueryClient();
  const startedFor = useRef<string | null>(null);
  const { mutate, isSuccess, isError } = useMutation({
    mutationFn: () => startAutomaticListingAiDrafts({ data: { productId } }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: listingAiQueryKey(productId) }),
  });

  useEffect(() => {
    if (startedFor.current === productId) {
      return;
    }

    startedFor.current = productId;
    mutate();
  }, [productId, mutate]);

  return { settled: isSuccess || isError };
}

/** Asks for another cover and puts it in the listing as soon as it is ready. */
function useAnotherCover(
  productId: string,
  slot: ListingAiSlot,
  onChoose: (draftId: string) => void,
) {
  const queryClient = useQueryClient();
  const awaited = useRef<string | null>(null);
  const request = useMutation({
    mutationFn: () => requestListingAiCover({ data: { productId } }),
    onSuccess: ({ draftId }) => {
      awaited.current = draftId;
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: listingAiQueryKey(productId) }),
  });

  useEffect(() => {
    const ready = slot.versions.find(({ draftId }) => draftId === awaited.current);

    if (ready !== undefined) {
      awaited.current = null;
      onChoose(ready.draftId);
    }
  }, [slot, onChoose]);

  return request;
}

const STAGE_TEXTS: Record<Extract<CoverState, "making" | "late">, string> = {
  making: "A IA está fazendo a capa… leva até 1 minuto",
  late: "A capa ainda não está pronta",
};

/** The photo open in the strip, large and in the middle, or what is still missing to show it. */
function PhotoStage({
  name,
  source,
  text,
  busy,
}: {
  name: string;
  source: string | null;
  /** Over the photo while another one is made, or in its place while there is none. */
  text: string | null;
  busy: boolean;
}) {
  return (
    // Sized by the height of the screen, so the button under it shows without scrolling.
    <div className="relative mx-auto aspect-square w-full max-w-50 overflow-hidden rounded-2xl bg-muted ring-1 ring-border @lg:max-w-[clamp(12.5rem,29svh,21.25rem)]">
      {source === null ? null : (
        <img
          src={source}
          alt={name}
          width={340}
          height={340}
          className="size-full object-contain"
        />
      )}
      {text === null ? null : (
        <p
          className={cn(
            "absolute inset-0 flex flex-col items-center justify-center gap-2 p-5 text-center text-sm font-medium text-balance",
            source === null ? "text-muted-foreground" : "bg-background/85",
          )}
          aria-live="polite"
        >
          {busy ? (
            <Icon
              icon={RefreshCircleIcon}
              className="size-5 animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
          ) : null}
          {text}
        </p>
      )}
    </div>
  );
}

/** The covers made so far, once there is more than one to pick from. */
function CoverVersions({
  slot,
  chosenDraftId,
  onChoose,
}: {
  slot: ListingAiSlot;
  chosenDraftId: string | null;
  onChoose: (draftId: string) => void;
}) {
  if (slot.versions.length < 2) {
    return null;
  }

  return (
    <fieldset className="mx-auto w-full max-w-105">
      <legend className="sr-only">Qual capa usar</legend>
      <div className="flex gap-1 rounded-xl bg-muted p-1">
        {slot.versions.map(({ draftId }, index) => (
          <button
            key={draftId}
            type="button"
            aria-pressed={draftId === chosenDraftId}
            onClick={() => onChoose(draftId)}
            className="min-h-11 flex-1 rounded-lg text-sm font-medium text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:bg-background aria-pressed:font-semibold aria-pressed:text-foreground aria-pressed:shadow-sm"
          >
            Capa {index + 1}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function attemptsText(attemptsLeft: number): string {
  if (attemptsLeft === 0) {
    return "a IA já fez as 3 que podia";
  }

  return attemptsLeft === 1 ? "com a IA, só mais uma vez" : "com a IA";
}

function AnotherCoverButton({
  slot,
  busy,
  onCreate,
}: {
  slot: ListingAiSlot;
  busy: boolean;
  onCreate: () => void;
}) {
  return (
    <button
      type="button"
      disabled={busy || slot.attemptsLeft === 0}
      onClick={onCreate}
      className="mx-auto flex min-h-16 w-full max-w-105 items-center gap-3 rounded-2xl border border-field-border bg-background px-4 py-3 text-left transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50"
    >
      <Icon icon={StarsIcon} className="size-6 shrink-0 text-brand-text" aria-hidden="true" />
      <span>
        <span className="block font-semibold">
          {slot.versions.length === 0 ? "Tentar de novo" : "Fazer outra"}
        </span>
        <span className="block text-sm text-muted-foreground">
          {attemptsText(slot.attemptsLeft)}
        </span>
      </span>
    </button>
  );
}

const SUBTITLES: Record<CoverState, string> = {
  ready: "A IA já fez a capa. Se gostou, toque em Continuar.",
  making:
    "A IA está terminando a capa. Pode continuar: o anúncio vai ao ar sozinho quando ela ficar pronta.",
  late: "A IA ainda não conseguiu fazer a capa. Pode continuar: ela tenta de novo, e o anúncio só vai ao ar com a capa pronta.",
  supplier: "Veja como as fotos vão sair no anúncio.",
  no_photo: "Este produto ainda está sem foto.",
};

function photoName(position: number): string {
  return position === COVER_POSITION ? "Capa" : `Foto ${position + 1}`;
}

/** The listing's cover: the AI drafts of the product, the one in use and how to get another. */
export function useListingCover({
  productId,
  hasSupplierPhoto,
  chosenDraftId,
  onChoose,
}: {
  readonly productId: string;
  readonly hasSupplierPhoto: boolean;
  readonly chosenDraftId: string | null;
  readonly onChoose: (draftId: string) => void;
}) {
  const automatic = useAutomaticDrafts(productId);
  const query = useListingAiSummary(productId);
  const slot =
    query.data?.photos.find(({ position }) => position === COVER_POSITION) ??
    emptySlot(COVER_POSITION);
  const another = useAnotherCover(productId, slot, onChoose);
  const firstChoice = chosenDraftId === null ? coverToChoose(slot) : null;

  useEffect(() => {
    if (firstChoice !== null) {
      onChoose(firstChoice);
    }
  }, [firstChoice, onChoose]);

  const state = coverState({
    hasSupplierPhoto,
    slot,
    chosenDraftId,
    starting: query.isPending || !automatic.settled,
  });
  return {
    slot,
    state,
    chosenDraftId,
    /** Another cover is on its way while one is already in use. */
    redoing: state === "ready" && (slot.running || another.isPending),
    /** The request is on its way to the server, before the AI even starts. */
    asking: another.isPending,
    createAnother: () => another.mutate(),
    onChoose,
  };
}

export type ListingCover = ReturnType<typeof useListingCover>;

/** What the cover's place shows: its photo, and the words over it while it is not final. */
function coverOnStage(cover: ListingCover, supplierCover: string | null) {
  if (cover.chosenDraftId !== null) {
    return {
      source: aiPhotoPath(cover.chosenDraftId),
      text: cover.redoing ? "A IA está fazendo outra capa… leva até 1 minuto" : null,
    };
  }

  if (cover.state === "making" || cover.state === "late") {
    return { source: null, text: STAGE_TEXTS[cover.state] };
  }

  return { source: supplierCover, text: null };
}

function CoverActions({ cover }: { cover: ListingCover }) {
  const { slot, chosenDraftId, state } = cover;
  const busy = state === "making" || cover.redoing || cover.asking;
  return (
    <>
      <CoverVersions slot={slot} chosenDraftId={chosenDraftId} onChoose={cover.onChoose} />
      {state === "making" || state === "supplier" ? null : (
        <AnotherCoverButton slot={slot} busy={busy} onCreate={cover.createAnother} />
      )}
      {busy || slot.failure === null ? null : (
        <p role="alert" className="mx-auto max-w-105 text-sm text-destructive">
          {AI_FAILURE_TEXTS[slot.failure]}
        </p>
      )}
    </>
  );
}

export function photosStepSubtitle(cover: ListingCover): string {
  return SUBTITLES[cover.state];
}

/**
 * First step of the publish screen: the listing's photos in order, the open one large. Only the
 * cover can be made again by the AI (decision of 22/12/2026); the others are there to look at.
 */
export function PhotosStep({
  supplierImages,
  cover,
}: {
  supplierImages: readonly string[];
  cover: ListingCover;
}) {
  const [openPosition, setOpenPosition] = useState(COVER_POSITION);
  const listingImages = supplierImages.slice(0, MAX_LISTING_PHOTOS);
  const stageCover = coverOnStage(cover, listingImages[COVER_POSITION] ?? null);
  const openImage = listingImages[openPosition];

  if (openImage === undefined) {
    return (
      <p className="text-sm text-muted-foreground">
        O fornecedor ainda não colocou foto neste produto.
      </p>
    );
  }

  const isCover = openPosition === COVER_POSITION;
  return (
    <div className="@container space-y-4">
      <PhotoStrip
        photos={listingImages.map((source, position) => ({
          position,
          name: photoName(position),
          src: position === COVER_POSITION ? stageCover.source : source,
        }))}
        openPosition={openPosition}
        onOpen={setOpenPosition}
      />
      <PhotoStage
        name={photoName(openPosition)}
        source={isCover ? stageCover.source : openImage}
        text={isCover ? stageCover.text : null}
        busy={cover.state === "making" || cover.redoing}
      />
      {isCover ? (
        <CoverActions cover={cover} />
      ) : (
        <p className="text-center text-sm text-muted-foreground">
          Esta foto é do fornecedor e vai junto no anúncio.
        </p>
      )}
    </div>
  );
}
