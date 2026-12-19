import { formatCents } from "@sellbridge/shared/money";
import { describe, expect, it } from "vitest";
import { costRiseWording } from "./cost-rise-wording";

describe("costRiseWording", () => {
  it("counts the listings and resellers a raised cost puts at a loss before it is saved", () => {
    const wording = costRiseWording({
      costCents: 20_000,
      previousCostCents: 9_500,
      listings: 3,
      resellers: 2,
    });

    expect(wording.title).toBe("3 anúncios passam a dar prejuízo");
    expect(wording.description).toBe(
      `Com o custo de ${formatCents(20_000)}, 3 anúncios de 2 revendedoras passam a dar prejuízo a cada venda. Eles param de vender até cada revendedora ajustar o preço, e elas recebem um aviso no SellBridge e por e-mail.`,
    );
    expect(wording.confirmLabel).toBe(`Salvar custo de ${formatCents(20_000)}`);
    expect(wording.cancelLabel).toBe(`Voltar para ${formatCents(9_500)}`);
  });

  it("speaks of one listing in the singular", () => {
    const wording = costRiseWording({
      costCents: 20_000,
      previousCostCents: 9_500,
      listings: 1,
      resellers: 1,
    });

    expect(wording.title).toBe("1 anúncio passa a dar prejuízo");
    expect(wording.description).toContain("1 anúncio de 1 revendedora passa a dar prejuízo");
    expect(wording.description).toContain(
      "Ele para de vender até a revendedora ajustar o preço, e ela recebe um aviso",
    );
  });
});
