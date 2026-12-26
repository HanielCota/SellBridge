import { describe, expect, it } from "vitest";
import {
  type PickupAddressNoticeInput,
  pickupAddressNoticeCopy,
  pickupDifferencesCopy,
} from "./pickup-address-copy";

const now = new Date("2026-12-09T12:00:00Z");

function check(overrides: Partial<PickupAddressNoticeInput>): PickupAddressNoticeInput {
  return {
    result: "missing",
    appliedAt: null,
    supplierName: "Fornecedor Teste",
    supplierAddress: {
      cep: "30130110",
      street: "Avenida Afonso Pena",
      number: "1500",
      complement: "",
      neighborhood: "Centro",
      city: "Belo Horizonte",
      state: "MG",
    },
    ...overrides,
  };
}

describe("pickupAddressNoticeCopy", () => {
  it("says nothing for a store already at the supplier's address", () => {
    const copy = pickupAddressNoticeCopy(check({ result: "ready" }), "shopee", now);

    expect(copy).toBeNull();
  });

  it("tells the reseller this week that SellBridge changed the address", () => {
    const copy = pickupAddressNoticeCopy(
      check({ result: "ready", appliedAt: new Date("2026-12-08T12:00:00Z") }),
      "shopee",
      now,
    );

    expect(copy?.label).toBe("Coleta e devolução no fornecedor");
  });

  it("stops telling about the change after a week", () => {
    const copy = pickupAddressNoticeCopy(
      check({ result: "ready", appliedAt: new Date("2026-12-01T12:00:00Z") }),
      "shopee",
      now,
    );

    expect(copy).toBeNull();
  });

  it("gives the supplier's address to copy when the Shopee shop does not have it", () => {
    const copy = pickupAddressNoticeCopy(check({}), "shopee", now);

    expect(copy?.addressLines).toEqual([
      "Avenida Afonso Pena, 1500",
      "Centro, Belo Horizonte - MG",
      "CEP 30130-110",
    ]);
    expect(copy?.actionLabel).toBe("Já cadastrei");
  });

  it("links straight to the Shopee address page", () => {
    const copy = pickupAddressNoticeCopy(check({}), "shopee", now);

    expect(copy?.link?.href).toBe("https://seller.shopee.com.br/portal/settings/shop/address");
  });

  it("splits the Shopee fix into copy, register and confirm steps", () => {
    const copy = pickupAddressNoticeCopy(check({}), "shopee", now);

    expect(copy?.guide).toEqual({
      addressStep: "Copie o endereço",
      linkStep: "Cadastre na Shopee",
      confirmStep: "Volte e confirme",
    });
  });

  it("keeps the plain steps on Mercado Livre, which has no address link", () => {
    const copy = pickupAddressNoticeCopy(check({}), "mercado_livre", now);

    expect(copy?.guide).toBeNull();
  });

  it("guides the change on Mercado Livre, which only the seller can make", () => {
    const copy = pickupAddressNoticeCopy(check({}), "mercado_livre", now);

    expect(copy?.steps.some((step) => step.includes("Meus dados › Endereços"))).toBe(true);
  });

  it("names the marketplace when several suppliers share the store", () => {
    const copy = pickupAddressNoticeCopy(
      check({ result: "several_suppliers", supplierName: null, supplierAddress: null }),
      "mercado_livre",
      now,
    );

    expect(copy?.paragraphs[0]).toContain("Mercado Livre");
    expect(copy?.actionLabel).toBeNull();
  });
});

describe("pickupDifferencesCopy", () => {
  it("names the parts to correct in the reseller's words", () => {
    expect(pickupDifferencesCopy(["number", "complement"])).toBe(
      "Achamos o endereço na Shopee, mas falta acertar o número e o complemento. Deixe igual ao do passo 1 e toque de novo em Já cadastrei.",
    );
  });

  it("says nothing when no shop address is close to the supplier's", () => {
    expect(pickupDifferencesCopy([])).toBeNull();
  });
});
