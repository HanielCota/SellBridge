import { describe, expect, it } from "vitest";
import { removalConsequence, removalDoneMessage } from "./removal-wording";

const kept = { liveListings: 0, resellers: 0, openOrders: 0, forGood: false };

describe("removalConsequence", () => {
  it("warns that a product nobody listed goes for good without undo", () => {
    const text = removalConsequence({ ...kept, forGood: true }, "Camiseta");

    expect(text).toContain("apagado de vez");
    expect(text).toContain("Não dá para desfazer");
  });

  it("counts the paused listings and the resellers, in the singular", () => {
    const text = removalConsequence({ ...kept, liveListings: 1, resellers: 1 }, "Camiseta");

    expect(text).toContain("1 anúncio de 1 revendedor será pausado");
  });

  it("counts the paused listings and the resellers, in the plural", () => {
    const text = removalConsequence({ ...kept, liveListings: 3, resellers: 2 }, "Camiseta");

    expect(text).toContain("3 anúncios de 2 revendedores serão pausados");
  });

  it("says the open orders still have to ship", () => {
    const text = removalConsequence({ ...kept, openOrders: 2 }, "Camiseta");

    expect(text).toContain("2 pedidos dele para enviar");
  });

  it("leaves the orders out when none is open and points to the undo", () => {
    const text = removalConsequence(kept, "Camiseta");

    expect(text).not.toContain("pedido");
    expect(text).toContain("Nenhum anúncio dele está no ar agora.");
    expect(text).toContain("Excluídos");
  });
});

describe("removalDoneMessage", () => {
  it("says it was erased when nothing was kept", () => {
    expect(removalDoneMessage({ kept: false, pausedTargets: 0 })).toBe("Produto apagado");
  });

  it("adds the paused listings when some were live", () => {
    expect(removalDoneMessage({ kept: true, pausedTargets: 2 })).toBe(
      "Produto excluído · 2 anúncios pausados",
    );
  });

  it("says only that it was deleted when no listing was live", () => {
    expect(removalDoneMessage({ kept: true, pausedTargets: 0 })).toBe("Produto excluído");
  });
});
