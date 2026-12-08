import type { ListingAiSlot } from "./draft-summary";

/**
 * The line under the title field: whose title is in it. A title still equal to the supplier's is
 * replaced by the AI's when it goes out (decision of 07/12/2026), so the screen says so instead of
 * letting the reseller think the supplier's title will be published.
 */
export function titleNote(
  slot: ListingAiSlot,
  field: { current: string; supplier: string },
): string {
  if (slot.versions.some(({ title }) => title === field.current)) {
    return "Título escrito pela IA só para você. Pode mudar se quiser.";
  }

  if (field.current !== field.supplier) {
    return "Título escrito por você.";
  }

  if (slot.running) {
    return "A IA está escrevendo um título só seu...";
  }

  return "Ao publicar, a IA troca este título por um escrito só para você.";
}
