import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LISTING_AI_AUTOMATIC_ATTEMPT } from "@sellbridge/shared/listing-ai";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { Icon } from "@/components/icons/icon";
import { CheckCircleIcon, RefreshCircleIcon, StarsIcon } from "@/components/icons/solar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  automaticPhotosToChoose,
  offersOriginalPhoto,
} from "@/features/listing-ai/automatic-photos";
import type { ListingAiSlot, ListingAiSummary } from "@/features/listing-ai/draft-summary";
import {
  getListingAiDrafts,
  requestListingAiDescription,
  requestListingAiPhoto,
  startAutomaticListingAiPhotos,
} from "@/features/listing-ai/listing-ai.functions";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

/** Shopee and TikTok Shop take up to 9 photos, the most any store takes. */
const MAX_AI_PHOTOS = 9;
const POLL_WHILE_RUNNING_MS = 3_000;
const NO_SLOTS: readonly ListingAiSlot[] = [];

export interface ChosenAiPhoto {
  position: number;
  draftId: string;
}

const FAILURES: Record<NonNullable<ListingAiSlot["failure"]>, string> = {
  source_unavailable:
    "Não conseguimos baixar a foto do fornecedor. Sua tentativa não foi gasta. Use a foto original.",
  generation_failed:
    "A IA não conseguiu refazer desta vez. Sua tentativa não foi gasta, pode tentar de novo.",
  unsupported_claims:
    "A IA mudou informações do produto, então o texto foi descartado. Sua tentativa não foi gasta, pode tentar de novo.",
  not_configured: "A IA está desligada no momento. Publique com as fotos e o texto do fornecedor.",
  out_of_credit:
    "A IA está sem crédito no momento. Publique com as fotos e o texto do fornecedor. A equipe já foi avisada.",
};

export function aiPhotoPath(draftId: string): string {
  return `/api/publicacao/fotos-ia/${draftId}`;
}

function listingAiQueryKey(productId: string) {
  return ["listing-ai", productId] as const;
}

function emptySlot(position: number): ListingAiSlot {
  return { position, versions: [], running: false, attemptsLeft: 3, failure: null };
}

function attemptsText(slot: ListingAiSlot): string {
  if (slot.attemptsLeft === 0) {
    return "Você já usou as 3 tentativas";
  }

  return slot.attemptsLeft === 1 ? "Resta 1 tentativa" : `Restam ${slot.attemptsLeft} tentativas`;
}

function isRunning(summary: ListingAiSummary | undefined): boolean {
  if (summary === undefined) {
    return false;
  }

  return summary.description.running || summary.photos.some(({ running }) => running);
}

function CreateButton({
  slot,
  pending,
  idleLabel,
  againLabel,
  onCreate,
}: {
  slot: ListingAiSlot;
  pending: boolean;
  idleLabel: string;
  againLabel: string;
  onCreate: () => void;
}) {
  const busy = pending || slot.running;
  const label = slot.versions.length === 0 ? idleLabel : againLabel;

  return (
    <Button
      type="button"
      variant="outline"
      className="w-full sm:w-auto"
      disabled={busy || slot.attemptsLeft === 0}
      onClick={onCreate}
    >
      <Icon
        icon={busy ? RefreshCircleIcon : StarsIcon}
        className={cn(busy && "animate-spin")}
        aria-hidden="true"
      />
      {busy ? "A IA está trabalhando… leva até 1 minuto" : label}
    </Button>
  );
}

function SlotStatus({ slot }: { slot: ListingAiSlot }) {
  return (
    <div className="space-y-1 text-sm" aria-live="polite">
      {slot.failure === null ? null : <p className="text-destructive">{FAILURES[slot.failure]}</p>}
      <p className="text-muted-foreground">{attemptsText(slot)}</p>
    </div>
  );
}

function PhotoOption({
  src,
  label,
  selected,
  onSelect,
}: {
  src: string;
  label: string;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        "group relative flex min-h-11 w-24 flex-col items-center gap-1 rounded-xl border-2 p-1 text-xs outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        selected ? "border-primary" : "border-transparent hover:border-border",
      )}
    >
      <img
        src={src}
        alt={label}
        width={88}
        height={88}
        loading="lazy"
        className="size-22 rounded-lg bg-muted object-cover"
      />
      <span className="flex items-center gap-1">
        {selected ? (
          <Icon icon={CheckCircleIcon} className="size-3.5 text-primary" aria-hidden="true" />
        ) : null}
        {label}
      </span>
    </button>
  );
}

function PhotoChoices({
  name,
  source,
  slot,
  chosenDraftId,
  onChoose,
}: {
  name: string;
  source: string;
  slot: ListingAiSlot;
  chosenDraftId: string | null;
  onChoose: (draftId: string | null) => void;
}) {
  return (
    <fieldset className="flex flex-wrap gap-2">
      <legend className="sr-only">Escolha a {name.toLowerCase()}</legend>
      {offersOriginalPhoto(slot) ? (
        <PhotoOption
          src={source}
          label="Original"
          selected={chosenDraftId === null}
          onSelect={() => onChoose(null)}
        />
      ) : null}
      {slot.versions.map((version) => (
        <PhotoOption
          key={version.draftId}
          src={aiPhotoPath(version.draftId)}
          label={version.attempt === LISTING_AI_AUTOMATIC_ATTEMPT ? "IA" : `IA ${version.attempt}`}
          selected={chosenDraftId === version.draftId}
          onSelect={() => onChoose(version.draftId)}
        />
      ))}
    </fieldset>
  );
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
            ? "A IA refaz esta foto em fundo branco, de frente"
            : "A IA refaz esta foto mudando só o ângulo"}
        </span>
      </div>
      <PhotoChoices
        name={name}
        source={source}
        slot={slot}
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

function DescriptionRow({
  slot,
  currentDescription,
  pending,
  onCreate,
  onUse,
}: {
  slot: ListingAiSlot;
  currentDescription: string;
  pending: boolean;
  onCreate: () => void;
  onUse: (description: string) => void;
}) {
  return (
    <section aria-labelledby="listing-ai-description" className="space-y-3 border-t pt-4">
      <h3 id="listing-ai-description" className="font-medium">
        Descrição nova
      </h3>
      <p className="text-sm text-muted-foreground">
        A IA escreve com outras palavras, sem mudar as informações do fornecedor.
      </p>
      {slot.versions.map((version) => {
        const text = version.description ?? "";
        const inUse = text === currentDescription;
        return (
          <div key={version.draftId} className="space-y-2 rounded-xl bg-muted/50 p-3">
            <p className="text-xs font-medium text-muted-foreground">Versão {version.attempt}</p>
            <p className="line-clamp-4 text-sm whitespace-pre-line">{text}</p>
            <Button
              type="button"
              variant={inUse ? "ghost" : "secondary"}
              size="sm"
              disabled={inUse}
              onClick={() => onUse(text)}
            >
              {inUse ? "Em uso na descrição" : "Usar esta descrição"}
            </Button>
          </div>
        );
      })}
      <div className="flex flex-col items-start gap-2">
        <CreateButton
          slot={slot}
          pending={pending}
          idleLabel="Reescrever com IA"
          againLabel="Reescrever de novo"
          onCreate={onCreate}
        />
        <SlotStatus slot={slot} />
      </div>
    </section>
  );
}

function ListingAiCardHeader() {
  return (
    <CardHeader className="space-y-1">
      <CardTitle className="section-title flex items-center gap-2">
        <Icon icon={StarsIcon} aria-hidden="true" />
        Fotos e descrição com IA
        <span className="text-sm font-normal text-muted-foreground">(opcional)</span>
      </CardTitle>
      <p className="text-sm text-muted-foreground">
        A IA refaz as fotos do fornecedor a partir da própria foto do produto e reescreve a
        descrição, para o seu anúncio não ficar igual ao de outros revendedores. A capa já é refeita
        sozinha quando você abre esta tela, sem gastar tentativa. Cada foto e a descrição podem ser
        refeitas até 3 vezes. Quando dá erro, a tentativa não conta.
      </p>
    </CardHeader>
  );
}

type DraftTarget = { kind: "photo"; position: number } | { kind: "description" };

/** The reseller's AI attempts on one product, polled while one is running. */
function useListingAiDrafts(productId: string, onRunningChange: (running: boolean) => void) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: listingAiQueryKey(productId),
    queryFn: () => getListingAiDrafts({ data: { productId } }),
    refetchInterval: (current) => (isRunning(current.state.data) ? POLL_WHILE_RUNNING_MS : false),
  });
  const running = isRunning(query.data);
  useEffect(() => onRunningChange(running), [running, onRunningChange]);

  const request = useMutation({
    mutationFn: (target: DraftTarget) =>
      target.kind === "photo"
        ? requestListingAiPhoto({ data: { productId, position: target.position } })
        : requestListingAiDescription({ data: { productId } }),
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: listingAiQueryKey(productId) }),
  });
  const pendingTarget: DraftTarget | undefined = request.isPending ? request.variables : undefined;
  return { query, request, pendingTarget };
}

/**
 * Starts the free automatic photo once when the screen opens; the server makes a second call (a
 * reload, a double effect) start nothing. A failure keeps the screen as it was, with the button.
 */
function useAutomaticPhotos(productId: string) {
  const queryClient = useQueryClient();
  const startedFor = useRef<string | null>(null);
  const start = useMutation({
    mutationFn: () => startAutomaticListingAiPhotos({ data: { productId } }),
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
 * white, others with a new angle) and the description, sees each version and picks one.
 */
export function ListingAiCard({
  productId,
  supplierImages,
  chosen,
  currentDescription,
  onChoose,
  onUseDescription,
  onRunningChange,
}: {
  productId: string;
  supplierImages: readonly string[];
  chosen: readonly ChosenAiPhoto[];
  currentDescription: string;
  onChoose: (position: number, draftId: string | null) => void;
  onUseDescription: (description: string) => void;
  onRunningChange: (running: boolean) => void;
}) {
  const { query, request, pendingTarget } = useListingAiDrafts(productId, onRunningChange);
  useAutomaticPhotos(productId);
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
              pending={pendingTarget?.kind === "photo" && pendingTarget.position === position}
              onCreate={() => request.mutate({ kind: "photo", position })}
              onChoose={(draftId) => choose(position, draftId)}
            />
          ))}
        </ul>
        <DescriptionRow
          slot={query.data?.description ?? emptySlot(0)}
          currentDescription={currentDescription}
          pending={pendingTarget?.kind === "description"}
          onCreate={() => request.mutate({ kind: "description" })}
          onUse={onUseDescription}
        />
      </CardContent>
    </Card>
  );
}
