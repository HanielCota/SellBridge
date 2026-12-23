import { useEffect, useRef } from "react";
import {
  type AutomaticDescriptionState,
  automaticDescriptionStep,
  automaticTextStep,
  automaticTitleOf,
} from "@/features/listing-ai/automatic-description";
import type { ListingAiSlot } from "@/features/listing-ai/draft-summary";
import { emptySlot, useListingAiSummary } from "./listing-ai-query";

interface TextField {
  readonly current: string;
  readonly supplier: string;
  readonly onUse: (text: string) => void;
}

const NO_TEXT_YET = emptySlot(0);

/**
 * What to say under a text that is still the supplier's, which never goes out (decision of
 * 08/12/2026); null once the text is the AI's or her own, or when the AI is switched off.
 */
function supplierTextNote(
  slot: ListingAiSlot,
  field: TextField,
  what: { readonly writing: string; readonly atPublish: string },
): string | null {
  const stillSupplier = field.supplier.trim() !== "" && field.current === field.supplier;

  if (!stillSupplier || slot.failure === "not_configured") {
    return null;
  }

  return slot.running ? what.writing : what.atPublish;
}

/** Puts the automatic AI title in the field once it is ready, unless the reseller changed it first. */
export function useAutomaticTitle(productId: string, field: TextField): string | null {
  const slot = useListingAiSummary(productId).data?.title ?? NO_TEXT_YET;
  const state = useRef<AutomaticDescriptionState>("waiting");
  const { current, supplier, onUse } = field;

  useEffect(() => {
    const step = automaticTextStep(state.current, automaticTitleOf(slot), { current, supplier });
    state.current = step.state;

    if (step.text !== null) {
      onUse(step.text);
    }
  }, [slot, current, supplier, onUse]);

  return supplierTextNote(slot, field, {
    writing: "A IA está escrevendo o título. Ele aparece aqui sozinho.",
    atPublish: "A IA troca este título ao publicar.",
  });
}

/** The description's counterpart of `useAutomaticTitle`. */
export function useAutomaticDescription(productId: string, field: TextField): string | null {
  const slot = useListingAiSummary(productId).data?.description ?? NO_TEXT_YET;
  const state = useRef<AutomaticDescriptionState>("waiting");
  const { current, supplier, onUse } = field;

  useEffect(() => {
    const step = automaticDescriptionStep(state.current, slot, { current, supplier });
    state.current = step.state;

    if (step.text !== null) {
      onUse(step.text);
    }
  }, [slot, current, supplier, onUse]);

  return supplierTextNote(slot, field, {
    writing: "A IA está escrevendo a descrição. Ela aparece aqui sozinha.",
    atPublish: "A IA troca esta descrição ao publicar.",
  });
}
