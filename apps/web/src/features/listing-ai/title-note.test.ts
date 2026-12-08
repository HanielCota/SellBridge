import { describe, expect, it } from "vitest";
import type { ListingAiSlot } from "./draft-summary";
import { titleNote } from "./title-note";

const SUPPLIER = "Batom Hidratante Vermelho 3,5g";
const AI_TITLE = "Batom Vermelho Hidratante de 3,5g";

function slot(overrides: Partial<ListingAiSlot> = {}): ListingAiSlot {
  return {
    position: 0,
    versions: [],
    running: false,
    attemptsLeft: 3,
    failure: null,
    ...overrides,
  };
}

const READY = slot({
  versions: [{ draftId: "title-0", attempt: 0, description: null, title: AI_TITLE }],
});

describe("titleNote", () => {
  it("says the AI wrote the title in the field", () => {
    expect(titleNote(READY, { current: AI_TITLE, supplier: SUPPLIER })).toBe(
      "Título escrito pela IA só para você. Pode mudar se quiser.",
    );
  });

  it("says the reseller wrote the title", () => {
    expect(titleNote(READY, { current: "Meu batom", supplier: SUPPLIER })).toBe(
      "Título escrito por você.",
    );
  });

  it("says the AI is still writing", () => {
    expect(titleNote(slot({ running: true }), { current: SUPPLIER, supplier: SUPPLIER })).toBe(
      "A IA está escrevendo um título só seu...",
    );
  });

  it("warns that the supplier's title is replaced when publishing", () => {
    expect(titleNote(slot(), { current: SUPPLIER, supplier: SUPPLIER })).toBe(
      "Ao publicar, a IA troca este título por um escrito só para você.",
    );
  });
});
