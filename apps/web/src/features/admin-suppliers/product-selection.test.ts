import { describe, expect, it } from "vitest";
import {
  pickedDrafts,
  publishOutcomeMessage,
  removalConsequence,
  removalOutcomeMessage,
  togglePage,
  togglePick,
  type PickedProduct,
} from "./product-selection";

const draft: PickedProduct = { id: "a", title: "Blusa", reviewStatus: "draft" };
const onSale: PickedProduct = { id: "b", title: "Saia", reviewStatus: "approved" };

describe("product picks", () => {
  it("adds a product and removes it on the second tap", () => {
    const once = togglePick(new Map(), draft);

    const twice = togglePick(once, draft);

    expect([...once.keys()]).toEqual(["a"]);
    expect(twice.size).toBe(0);
  });

  it("keeps the picks of other pages when a page is selected and cleared", () => {
    const fromOtherPage = togglePick(new Map(), onSale);

    const withPage = togglePage(fromOtherPage, [draft], true);
    const pageCleared = togglePage(withPage, [draft], false);

    expect([...withPage.keys()]).toEqual(["b", "a"]);
    expect([...pageCleared.keys()]).toEqual(["b"]);
  });

  it("counts only drafts as publishable", () => {
    const picks = togglePage(new Map(), [draft, onSale], true);

    expect(pickedDrafts(picks)).toEqual([draft]);
  });
});

describe("publishOutcomeMessage", () => {
  it("says how many went on sale", () => {
    expect(publishOutcomeMessage(1, 0)).toBe("1 produto publicado");
    expect(publishOutcomeMessage(12, 0)).toBe("12 produtos publicados");
  });

  it("says how many stayed drafts beside the published ones", () => {
    expect(publishOutcomeMessage(3, 1)).toBe(
      "3 produtos publicados; 1 produto ficou em rascunho. Veja o motivo abaixo.",
    );
  });

  it("says nothing went on sale when every draft was refused", () => {
    expect(publishOutcomeMessage(0, 2)).toBe(
      "Nada publicado: 2 produtos ficaram em rascunho. Veja o motivo de cada um abaixo.",
    );
  });
});

describe("removalOutcomeMessage", () => {
  it("names what is gone for good, what was kept and the paused listings", () => {
    expect(removalOutcomeMessage({ deleted: 2, hidden: 164, pausedTargets: 30, refused: 0 })).toBe(
      "2 produtos apagados de vez · 164 produtos em Excluídos · 30 anúncios pausados",
    );
  });

  it("points to the reasons when some product stayed as it was", () => {
    expect(removalOutcomeMessage({ deleted: 1, hidden: 0, pausedTargets: 0, refused: 1 })).toBe(
      "1 produto apagado de vez · 1 produto sem mudança, veja o motivo abaixo",
    );
  });

  it("says nothing was deleted when every product was refused", () => {
    expect(removalOutcomeMessage({ deleted: 0, hidden: 0, pausedTargets: 0, refused: 0 })).toBe(
      "Nada foi excluído",
    );
  });
});

describe("removalConsequence", () => {
  it("speaks of one product or of the whole selection", () => {
    expect(removalConsequence(1)).toMatch(/^O produto sai do catálogo/u);
    expect(removalConsequence(166)).toMatch(/^Os 166 produtos saem/u);
  });
});
