import { useMutation, useQueryClient } from "@tanstack/react-query";
import { LISTING_AI_AUTOMATIC_ATTEMPT } from "@sellbridge/shared/listing-ai";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  type AutomaticDescriptionState,
  automaticTextStep,
  automaticTitleOf,
  type DescriptionInUse,
  titleInUse,
} from "@/features/listing-ai/automatic-description";
import type { ListingAiSlot, ListingAiVersion } from "@/features/listing-ai/draft-summary";
import { requestListingAiTitle } from "@/features/listing-ai/listing-ai.functions";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import {
  CreateButton,
  emptySlot,
  listingAiQueryKey,
  SlotStatus,
  useListingAiSummary,
} from "./listing-ai-parts";

/** "título da IA" for the automatic run, then "título da IA 1" to 3 for the paid attempts. */
function versionName(version: ListingAiVersion): string {
  return version.attempt === LISTING_AI_AUTOMATIC_ATTEMPT
    ? "título da IA"
    : `título da IA ${version.attempt}`;
}

// The supplier's title never goes out (decision of 07/12/2026): the badge says what happens to it.
const IN_USE_TEXT: Record<Exclude<DescriptionInUse["source"], "ai">, string> = {
  supplier: "A IA troca este título ao publicar",
  edited: "Em uso: título escrito por você",
};

function InUseBadge({ inUse }: { inUse: DescriptionInUse }) {
  const label =
    inUse.source === "ai" ? `Em uso: ${versionName(inUse.version)}` : IN_USE_TEXT[inUse.source];

  return (
    <span
      className={cn(
        "inline-flex min-h-7 items-center self-start rounded-full px-3 text-xs font-medium",
        inUse.source === "supplier" ? "bg-muted text-foreground" : "bg-primary/10 text-primary",
      )}
    >
      {label}
    </span>
  );
}

function TitleVersions({
  slot,
  current,
  onUse,
}: {
  slot: ListingAiSlot;
  current: string;
  onUse: (title: string) => void;
}) {
  const versions = slot.versions.filter(({ title }) => title !== null);

  if (versions.length === 0) {
    return null;
  }

  return (
    <details className="rounded-xl bg-muted/50 p-3 text-sm">
      <summary className="min-h-11 cursor-pointer content-center font-medium">
        Ver os títulos da IA ({versions.length})
      </summary>
      <ul className="mt-2 space-y-3">
        {versions.map((version) => {
          const text = version.title ?? "";
          const inUse = text === current;
          return (
            <li key={version.draftId} className="space-y-2 rounded-lg bg-background p-3">
              <p className="text-xs font-medium text-muted-foreground first-letter:uppercase">
                {versionName(version)}
              </p>
              <p>{text}</p>
              <Button
                type="button"
                variant={inUse ? "ghost" : "secondary"}
                size="sm"
                disabled={inUse}
                onClick={() => onUse(text)}
              >
                {inUse ? "✓ Em uso no título" : "Usar este título"}
              </Button>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/** Puts the automatic AI title in the field once it is ready, unless the reseller changed it first. */
function useAutomaticTitle(
  slot: ListingAiSlot,
  field: { current: string; supplier: string },
  onUse: (title: string) => void,
) {
  const state = useRef<AutomaticDescriptionState>("waiting");
  const { current, supplier } = field;

  useEffect(() => {
    const step = automaticTextStep(state.current, automaticTitleOf(slot), { current, supplier });
    state.current = step.state;

    if (step.text !== null) {
      onUse(step.text);
    }
  }, [slot, current, supplier, onUse]);
}

/**
 * The AI title under the title field, built like the description's: which title is in use, the
 * button to rewrite it (3 attempts) and the AI versions to pick from. The automatic one (started
 * by the AI card when the screen opens) goes into the field by itself.
 */
export function ListingAiTitle({
  productId,
  currentTitle,
  supplierTitle,
  onUse,
}: {
  productId: string;
  currentTitle: string;
  supplierTitle: string;
  onUse: (title: string) => void;
}) {
  const queryClient = useQueryClient();
  const query = useListingAiSummary(productId);
  const slot = query.data?.title ?? emptySlot(0);
  const field = { current: currentTitle, supplier: supplierTitle };
  useAutomaticTitle(slot, field, onUse);
  const request = useMutation({
    mutationFn: () => requestListingAiTitle({ data: { productId } }),
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: listingAiQueryKey(productId) }),
  });

  return (
    <div className="space-y-3 pt-2">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <InUseBadge inUse={titleInUse(slot, field)} />
        <CreateButton
          slot={slot}
          pending={request.isPending}
          idleLabel="Reescrever com IA"
          againLabel="Reescrever de novo"
          onCreate={() => request.mutate()}
        />
      </div>
      <SlotStatus slot={slot} />
      <TitleVersions slot={slot} current={currentTitle} onUse={onUse} />
    </div>
  );
}
