import { useMutation, useQueryClient } from "@tanstack/react-query";
import { LISTING_AI_AUTOMATIC_ATTEMPT } from "@sellbridge/shared/listing-ai";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  type AutomaticDescriptionState,
  automaticDescriptionStep,
  type DescriptionInUse,
  descriptionInUse,
} from "@/features/listing-ai/automatic-description";
import type { ListingAiSlot, ListingAiVersion } from "@/features/listing-ai/draft-summary";
import { requestListingAiDescription } from "@/features/listing-ai/listing-ai.functions";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import {
  CreateButton,
  emptySlot,
  listingAiQueryKey,
  SlotStatus,
  useListingAiSummary,
} from "./listing-ai-parts";

/** "texto da IA" for the automatic run, then "texto da IA 1" to 3 for the paid attempts. */
function versionName(version: ListingAiVersion): string {
  return version.attempt === LISTING_AI_AUTOMATIC_ATTEMPT
    ? "texto da IA"
    : `texto da IA ${version.attempt}`;
}

const IN_USE_TEXT: Record<Exclude<DescriptionInUse["source"], "ai">, string> = {
  supplier: "Em uso: texto do fornecedor",
  edited: "Em uso: texto editado por você",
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

function DescriptionVersions({
  slot,
  current,
  onUse,
}: {
  slot: ListingAiSlot;
  current: string;
  onUse: (description: string) => void;
}) {
  if (slot.versions.length === 0) {
    return null;
  }

  return (
    <details className="rounded-xl bg-muted/50 p-3 text-sm">
      <summary className="min-h-11 cursor-pointer content-center font-medium">
        Ver os textos da IA ({slot.versions.length})
      </summary>
      <ul className="mt-2 space-y-3">
        {slot.versions.map((version) => {
          const text = version.description ?? "";
          const inUse = text === current;
          return (
            <li key={version.draftId} className="space-y-2 rounded-lg bg-background p-3">
              <p className="text-xs font-medium text-muted-foreground first-letter:uppercase">
                {versionName(version)}
              </p>
              <p className="line-clamp-4 whitespace-pre-line">{text}</p>
              <Button
                type="button"
                variant={inUse ? "ghost" : "secondary"}
                size="sm"
                disabled={inUse}
                onClick={() => onUse(text)}
              >
                {inUse ? "✓ Em uso na descrição" : "Usar este texto"}
              </Button>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/** Puts the automatic AI text in the field once it is ready, unless the reseller changed it first. */
function useAutomaticDescription(
  slot: ListingAiSlot,
  field: { current: string; supplier: string },
  onUse: (description: string) => void,
) {
  const state = useRef<AutomaticDescriptionState>("waiting");
  const { current, supplier } = field;

  useEffect(() => {
    const step = automaticDescriptionStep(state.current, slot, { current, supplier });
    state.current = step.state;

    if (step.text !== null) {
      onUse(step.text);
    }
  }, [slot, current, supplier, onUse]);
}

/**
 * The AI rewrite of the description, shown right under the description field: which text is in
 * use, the button to rewrite it (3 attempts) and the AI versions to pick from. The automatic text
 * (free, started by the AI card when the screen opens) goes into the field by itself.
 */
export function ListingAiDescription({
  productId,
  currentDescription,
  supplierDescription,
  onUse,
}: {
  productId: string;
  currentDescription: string;
  supplierDescription: string;
  onUse: (description: string) => void;
}) {
  const queryClient = useQueryClient();
  const query = useListingAiSummary(productId);
  const slot = query.data?.description ?? emptySlot(0);
  const field = { current: currentDescription, supplier: supplierDescription };
  useAutomaticDescription(slot, field, onUse);
  const request = useMutation({
    mutationFn: () => requestListingAiDescription({ data: { productId } }),
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: listingAiQueryKey(productId) }),
  });

  if (supplierDescription.trim() === "") {
    return null;
  }

  return (
    <div className="space-y-3 pt-2">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <InUseBadge inUse={descriptionInUse(slot, field)} />
        <CreateButton
          slot={slot}
          pending={request.isPending}
          idleLabel="Reescrever com IA"
          againLabel="Reescrever de novo"
          onCreate={() => request.mutate()}
        />
      </div>
      <SlotStatus slot={slot} />
      <DescriptionVersions slot={slot} current={currentDescription} onUse={onUse} />
    </div>
  );
}
