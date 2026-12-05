import { useMutation, useQueryClient } from "@tanstack/react-query";
import { LISTING_AI_AUTOMATIC_ATTEMPT } from "@sellbridge/shared/listing-ai";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { Icon } from "@/components/icons/icon";
import { StarsIcon } from "@/components/icons/solar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  CreateButton,
  emptySlot,
  isRunning,
  listingAiQueryKey,
  SlotStatus,
  useListingAiSummary,
} from "./listing-ai-parts";
import { type PhotoChoice, PhotoChoices } from "./photo-choices";
import {
  automaticPhotosToChoose,
  offersOriginalPhoto,
} from "@/features/listing-ai/automatic-photos";
import type { ListingAiSlot } from "@/features/listing-ai/draft-summary";
import {
  requestListingAiPhoto,
  startAutomaticListingAiDrafts,
} from "@/features/listing-ai/listing-ai.functions";
import { errorMessage } from "@/lib/errors";

/** Shopee and TikTok Shop take up to 9 photos, the most any store takes. */
const MAX_AI_PHOTOS = 9;
const NO_SLOTS: readonly ListingAiSlot[] = [];

export interface ChosenAiPhoto {
  position: number;
  draftId: string;
}

export function aiPhotoPath(draftId: string): string {
  return `/api/publicacao/fotos-ia/${draftId}`;
}

function photoChoices(source: string, slot: ListingAiSlot): PhotoChoice[] {
  const original = offersOriginalPhoto(slot)
    ? [{ src: source, label: "Original", draftId: null }]
    : [];
  return [
    ...original,
    ...slot.versions.map((version) => ({
      src: aiPhotoPath(version.draftId),
      label: version.attempt === LISTING_AI_AUTOMATIC_ATTEMPT ? "IA" : `IA ${version.attempt}`,
      draftId: version.draftId,
    })),
  ];
}

function PhotoRow({
  source,
  slot,
  chosenDraftId,
  pending,
  onCreate,
  onChoose,
}: {
  source: string;
  slot: ListingAiSlot;
  chosenDraftId: string | null;
  pending: boolean;
  onCreate: () => void;
  onChoose: (draftId: string | null) => void;
}) {
  const name = slot.position === 0 ? "Capa" : `Foto ${slot.position + 1}`;

  return (
    <li className="space-y-3 border-t pt-4 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-medium">{name}</h3>
        <span className="text-xs text-muted-foreground">
          {slot.position === 0
            ? "A IA refaz esta foto em fundo branco, de outro ângulo"
            : "A IA refaz esta foto mudando só o ângulo"}
        </span>
      </div>
      <PhotoChoices
        name={name}
        choices={photoChoices(source, slot)}
        chosenDraftId={chosenDraftId}
        onChoose={onChoose}
      />
      <div className="flex flex-col items-start gap-2">
        <CreateButton
          slot={slot}
          pending={pending}
          idleLabel="Refazer com IA"
          againLabel="Refazer de novo"
          onCreate={onCreate}
        />
        <SlotStatus slot={slot} />
      </div>
    </li>
  );
}

function ListingAiCardHeader() {
  return (
    <CardHeader className="space-y-1">
      <CardTitle className="section-title flex items-center gap-2">
        <Icon icon={StarsIcon} aria-hidden="true" />
        Fotos com IA
        <span className="text-sm font-normal text-muted-foreground">(opcional)</span>
      </CardTitle>
      <p className="text-sm text-muted-foreground">
        A IA refaz as fotos do fornecedor a partir da própria foto do produto, para o seu anúncio
        não ficar igual ao de outros revendedores. A capa já é refeita sozinha quando você abre esta
        tela, sem gastar tentativa. Cada foto pode ser refeita até 3 vezes. Quando dá erro, a
        tentativa não conta.
      </p>
    </CardHeader>
  );
}

/** The reseller's AI photos on one product, with the request for a new attempt. */
function useListingAiPhotos(productId: string, onRunningChange: (running: boolean) => void) {
  const queryClient = useQueryClient();
  const query = useListingAiSummary(productId);
  const running = isRunning(query.data);
  useEffect(() => onRunningChange(running), [running, onRunningChange]);

  const request = useMutation({
    mutationFn: (position: number) => requestListingAiPhoto({ data: { productId, position } }),
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: listingAiQueryKey(productId) }),
  });
  const pendingPosition = request.isPending ? request.variables : undefined;
  return { query, request, pendingPosition };
}

/**
 * Starts the free automatic cover and description once when the screen opens; the server makes a second call (a
 * reload, a double effect) start nothing. A failure keeps the screen as it was, with the button.
 */
function useAutomaticDrafts(productId: string) {
  const queryClient = useQueryClient();
  const startedFor = useRef<string | null>(null);
  const start = useMutation({
    mutationFn: () => startAutomaticListingAiDrafts({ data: { productId } }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: listingAiQueryKey(productId) }),
  });
  const { mutate } = start;

  useEffect(() => {
    if (startedFor.current === productId) {
      return;
    }

    startedFor.current = productId;
    mutate();
  }, [productId, mutate]);
}

/** Picks each finished automatic photo once, unless the reseller already chose that photo. */
function useChooseAutomaticPhotos(
  slots: readonly ListingAiSlot[],
  onChoose: (position: number, draftId: string | null) => void,
) {
  const handledPositions = useRef(new Set<number>());

  useEffect(() => {
    for (const { position, draftId } of automaticPhotosToChoose(slots, handledPositions.current)) {
      handledPositions.current.add(position);
      onChoose(position, draftId);
    }
  }, [slots, onChoose]);

  return (position: number, draftId: string | null) => {
    handledPositions.current.add(position);
    onChoose(position, draftId);
  };
}

/**
 * The optional AI step of the publish screen: the reseller recreates supplier photos (cover on
 * white, others with a new angle), sees each version and picks one. It also starts the automatic
 * description, which `ListingAiDescription` shows next to the description field.
 */
export function ListingAiCard({
  productId,
  supplierImages,
  chosen,
  onChoose,
  onRunningChange,
}: {
  productId: string;
  supplierImages: readonly string[];
  chosen: readonly ChosenAiPhoto[];
  onChoose: (position: number, draftId: string | null) => void;
  onRunningChange: (running: boolean) => void;
}) {
  const { query, request, pendingPosition } = useListingAiPhotos(productId, onRunningChange);
  useAutomaticDrafts(productId);
  const choose = useChooseAutomaticPhotos(query.data?.photos ?? NO_SLOTS, onChoose);
  const photos = supplierImages.slice(0, MAX_AI_PHOTOS);
  const slots = new Map(query.data?.photos.map((slot) => [slot.position, slot]));
  const chosenByPosition = new Map(chosen.map(({ position, draftId }) => [position, draftId]));

  return (
    <Card>
      <ListingAiCardHeader />
      <CardContent className="space-y-4">
        {query.isError ? (
          <p className="text-sm text-destructive">{errorMessage(query.error)}</p>
        ) : null}
        <ul className="space-y-4">
          {photos.map((source, position) => (
            <PhotoRow
              key={source}
              source={source}
              slot={slots.get(position) ?? emptySlot(position)}
              chosenDraftId={chosenByPosition.get(position) ?? null}
              pending={pendingPosition === position}
              onCreate={() => request.mutate(position)}
              onChoose={(draftId) => choose(position, draftId)}
            />
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
