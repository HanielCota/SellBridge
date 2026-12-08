import { useEffect, useRef } from "react";
import {
  type AutomaticDescriptionState,
  automaticTextStep,
  automaticTitleOf,
} from "@/features/listing-ai/automatic-description";
import type { ListingAiSlot } from "@/features/listing-ai/draft-summary";
import { titleNote } from "@/features/listing-ai/title-note";
import { emptySlot, useListingAiSummary } from "./listing-ai-parts";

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
 * The AI title under the title field: the automatic one (started by the AI card when the screen
 * opens) goes into the field by itself, and one line says whose title is in use.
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
  const query = useListingAiSummary(productId);
  const slot = query.data?.title ?? emptySlot(0);
  const field = { current: currentTitle, supplier: supplierTitle };
  useAutomaticTitle(slot, field, onUse);

  return (
    <p className="pt-1.5 text-sm text-muted-foreground" aria-live="polite">
      {titleNote(slot, field)}
    </p>
  );
}
