import { describe, expect, it } from "vitest";
import { PRODUCT_UNITS } from "@sellbridge/shared/product-fiscal";
import { SHOPEE_MEASURE_UNITS, shopeeTaxInfo } from "./tax-info.ts";

// tax_info.measure_unit, as listed in the v2.product.add_item reference (06/12/2026).
const SHOPEE_UNIT_LIST = new Set(
  (
    "AMPOLA BALDE BANDEJ BARRA BISNAG BLOCO BOBINA BOMB CAPS CART CENTO CJ CM CM2 CX CX2 CX3 CX5 " +
    "CX10 CX15 CX20 CX25 CX50 CX100 DISP DUZIA EMBAL FARDO FOLHA FRASCO GALAO GF GRAMAS JOGO KG " +
    "KIT LATA LITRO M M2 M3 MILHEI ML MWH PACOTE PALETE PARES PC POTE K RESMA ROLO SACO SACOLA " +
    "TAMBOR TANQUE TON TUBO UN VASIL VIDRO"
  ).split(" "),
);
const COMPLETE = { ncm: "64029990", origin: 0, unit: "PAR", cest: "2802100" } as const;

describe("SHOPEE_MEASURE_UNITS", () => {
  it.each(PRODUCT_UNITS)("maps the panel unit %s to a unit Shopee lists", (unit) => {
    const sent = SHOPEE_MEASURE_UNITS[unit];

    expect(SHOPEE_UNIT_LIST.has(sent)).toBe(true);
  });

  it.each([
    ["PAR", "PARES"],
    ["MT", "M"],
    ["LT", "LITRO"],
  ] as const)("spells %s as Shopee's %s", (unit, sent) => {
    expect(SHOPEE_MEASURE_UNITS[unit]).toBe(sent);
  });
});

describe("shopeeTaxInfo", () => {
  it("leaves the block out for a product without fiscal data", () => {
    const empty = { ncm: null, origin: null, unit: null, cest: null };

    expect(shopeeTaxInfo(undefined)).toBeUndefined();
    expect(shopeeTaxInfo(empty)).toBeUndefined();
  });

  it("sends every field of a complete product", () => {
    const taxInfo = shopeeTaxInfo(COMPLETE);

    expect(taxInfo).toEqual({
      ncm: "64029990",
      origin: "0",
      measure_unit: "PARES",
      cest: "2802100",
    });
  });

  it("sends 00 for a missing NCM and a blank CEST", () => {
    const taxInfo = shopeeTaxInfo({ ...COMPLETE, ncm: null, cest: "  " });

    expect(taxInfo).toMatchObject({ ncm: "00", cest: "00" });
  });

  it("asks the supplier for the unit when only the unit is missing", () => {
    const missingUnit = { ...COMPLETE, unit: null };

    expect(() => shopeeTaxInfo(missingUnit)).toThrow(
      "Falta a unidade do produto nos dados fiscais do cadastro do fornecedor.",
    );
  });

  it("asks the supplier for both when origin and unit are missing", () => {
    const onlyNcm = { ncm: "64029990", origin: null, unit: null, cest: null };

    expect(() => shopeeTaxInfo(onlyNcm)).toThrow(
      "Faltam a origem e a unidade do produto nos dados fiscais do cadastro do fornecedor.",
    );
  });
});
