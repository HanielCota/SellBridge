import { describe, expect, test } from "vitest";
import {
  CARD_CODE_MESSAGE,
  CARD_EXPIRED_MESSAGE,
  CARD_EXPIRY_MESSAGE,
  CARD_NUMBER_MESSAGE,
  HOLDER_DOCUMENT_MESSAGE,
  cardFormSchema,
  maskCardExpiry,
  maskCardNumber,
  maskHolderDocument,
  passesLuhn,
} from "./card-form";

const NOW = new Date("2026-11-29T12:00:00Z");
const schema = cardFormSchema(() => NOW);
const valid = {
  number: "4111 1111 1111 1111",
  holderName: "ANA REVENDEDORA",
  expiry: "05/31",
  securityCode: "123",
  holderDocument: "529.982.247-25",
  phone: "(11) 98765-4321",
  cep: "01001-000",
  addressNumber: "10",
};

function messageOf(input: typeof valid): string | undefined {
  const parsed = schema.safeParse(input);
  return parsed.success ? undefined : parsed.error.issues[0]?.message;
}

describe("cardFormSchema", () => {
  test("keeps only the digits and splits the expiry into month and four-digit year", () => {
    const parsed = schema.parse(valid);

    expect(parsed).toEqual({
      number: "4111111111111111",
      holderName: "ANA REVENDEDORA",
      expiry: { month: "05", year: "2031" },
      securityCode: "123",
      holderDocument: "52998224725",
      phone: "11987654321",
      cep: "01001000",
      addressNumber: "10",
    });
  });

  test("refuses a number with a mistyped digit", () => {
    expect(messageOf({ ...valid, number: "4111 1111 1111 1112" })).toBe(CARD_NUMBER_MESSAGE);
  });

  test("refuses a number that is too short", () => {
    expect(messageOf({ ...valid, number: "4111 1111" })).toBe(CARD_NUMBER_MESSAGE);
  });

  test("refuses a month that does not exist", () => {
    expect(messageOf({ ...valid, expiry: "13/31" })).toBe(CARD_EXPIRY_MESSAGE);
  });

  test("refuses a card that expired last month", () => {
    expect(messageOf({ ...valid, expiry: "10/26" })).toBe(CARD_EXPIRED_MESSAGE);
  });

  test("accepts a card that expires this month", () => {
    expect(messageOf({ ...valid, expiry: "11/26" })).toBeUndefined();
  });

  test("refuses a phone without area code", () => {
    expect(messageOf({ ...valid, phone: "98765-4321" })).toBe(
      "Informe o telefone com DDD, como (11) 98765-4321",
    );
  });

  test("refuses an incomplete CEP", () => {
    expect(messageOf({ ...valid, cep: "01001" })).toBe(
      "Informe os 8 números do CEP, como 01310-100",
    );
  });

  test("refuses a security code with two digits", () => {
    expect(messageOf({ ...valid, securityCode: "12" })).toBe(CARD_CODE_MESSAGE);
  });
});

describe("card owner's CPF or CNPJ", () => {
  test("keeps only the CPF digits", () => {
    const parsed = schema.parse(valid);

    expect(parsed.holderDocument).toBe("52998224725");
  });

  test("accepts a CNPJ", () => {
    const parsed = schema.parse({ ...valid, holderDocument: "11.222.333/0001-81" });

    expect(parsed.holderDocument).toBe("11222333000181");
  });

  test("refuses a CPF with a mistyped digit", () => {
    expect(messageOf({ ...valid, holderDocument: "529.982.247-26" })).toBe(HOLDER_DOCUMENT_MESSAGE);
  });

  test("refuses an empty document", () => {
    expect(messageOf({ ...valid, holderDocument: "" })).toBe(HOLDER_DOCUMENT_MESSAGE);
  });

  test("masks a CPF while it fits and a CNPJ once it is longer", () => {
    expect(maskHolderDocument("52998224725")).toBe("529.982.247-25");
    expect(maskHolderDocument("11222333000181")).toBe("11.222.333/0001-81");
  });
});

describe("card masks", () => {
  test("groups the number in fours as it is typed", () => {
    expect(maskCardNumber("41111111111")).toBe("4111 1111 111");
  });

  test("writes the expiry as MM/AA", () => {
    expect(maskCardExpiry("0531")).toBe("05/31");
  });

  test("passes the Luhn check for a known test card", () => {
    expect(passesLuhn("5555555555554444")).toBe(true);
  });
});
