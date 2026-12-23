import { describe, expect, it } from "vitest";
import { hasEstimatedFees, missingWeightNote, ratesNote } from "./mercado-livre-rates-note";

const now = new Date("2026-11-16T15:00:00Z");
const threeHoursAgo = "2026-11-16T12:00:00.000Z";

describe("hasEstimatedFees", () => {
  const live = { liveCommission: true, liveShipping: true, readAt: threeHoursAgo };

  it("is exact when the store answered the commission and the shipping", () => {
    expect(hasEstimatedFees(live, 300)).toBe(false);
  });

  it("is an estimate when Mercado Livre answered only one of them", () => {
    expect(hasEstimatedFees({ ...live, liveShipping: false }, 300)).toBe(true);
    expect(hasEstimatedFees({ ...live, liveCommission: false }, 300)).toBe(true);
  });

  it("is an estimate before the answer and for a product without weight", () => {
    expect(hasEstimatedFees(null, 300)).toBe(true);
    expect(hasEstimatedFees(live, null)).toBe(true);
  });
});

describe("ratesNote", () => {
  it("tells the reseller to turn on Mercado Envios when the store has none", () => {
    const source = {
      liveCommission: false,
      liveShipping: false,
      readAt: null,
      mercadoEnviosOff: true,
    };

    expect(ratesNote(source, now)).toContain(
      "ative o Mercado Envios em envios.mercadolivre.com.br",
    );
  });

  it("keeps the live commission beside the Mercado Envios advice", () => {
    const readAt = new Date(now.getTime() - 60_000).toISOString();
    const source = { liveCommission: true, liveShipping: false, readAt, mercadoEnviosOff: true };

    const note = ratesNote(source, now);

    expect(note).toMatch(/^Comissão da sua loja no Mercado Livre, consultada/);
    expect(note).toContain("sem o Mercado Envios ativado");
  });

  it("says the numbers are an estimate when nothing came from the store", () => {
    expect(ratesNote(null, now)).toMatch(/^Estimativa:/);
    expect(ratesNote({ liveCommission: false, liveShipping: false, readAt: null }, now)).toMatch(
      /^Estimativa:/,
    );
  });

  it("says when the store's commission and shipping were read", () => {
    const note = ratesNote(
      { liveCommission: true, liveShipping: true, readAt: threeHoursAgo },
      now,
    );

    expect(note).toBe("Comissão e frete da sua loja no Mercado Livre, consultados há 3 horas.");
  });

  it("says the shipping is an estimate without blaming only the supplier", () => {
    const note = ratesNote(
      { liveCommission: true, liveShipping: false, readAt: threeHoursAgo },
      now,
    );

    expect(note).toContain("Comissão da sua loja no Mercado Livre, consultada há 3 horas.");
    expect(note).toContain("faltam as medidas da embalagem ou o Mercado Livre não respondeu");
  });

  it("says the commission is an estimate without blaming only the product", () => {
    const note = ratesNote(
      { liveCommission: false, liveShipping: true, readAt: threeHoursAgo },
      now,
    );

    expect(note).toContain("Frete da sua loja no Mercado Livre, consultado há 3 horas.");
    expect(note).toContain("falta a categoria do produto no Mercado Livre ou ele não respondeu");
  });
});

describe("missingWeightNote", () => {
  it("says shipping is estimated at 0,5 kg when the product has no weight", () => {
    const note = missingWeightNote(null);

    expect(note).toBe(
      "O peso do produto não foi informado: o frete foi estimado para um pacote de até 0,5 kg e pode sair mais caro.",
    );
  });

  it("says nothing when the product has a weight", () => {
    const note = missingWeightNote(1300);

    expect(note).toBeNull();
  });
});
