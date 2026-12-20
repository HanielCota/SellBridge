import { describe, expect, it } from "vitest";
import { labelAddressOutcome } from "./label-address-outcome";

describe("labelAddressOutcome", () => {
  it("fills nothing when the label had no address", () => {
    expect(labelAddressOutcome({})).toMatchObject({ filled: false, complete: false });
  });

  it("asks to complete the address when part of it was missing", () => {
    const outcome = labelAddressOutcome({
      recipient: "Maria Souza",
      city: "São Paulo",
      postalCode: "01310-100",
    });

    expect(outcome).toMatchObject({ filled: true, complete: false });
    expect(outcome.message).toContain("Complete o que faltar");
  });

  it("fills nothing when a file only had a stray name or a number like a CEP", () => {
    expect(labelAddressOutcome({ recipient: "Nota fiscal eletrônica" })).toMatchObject({
      filled: false,
    });
    expect(labelAddressOutcome({ postalCode: "12345-678" })).toMatchObject({ filled: false });
    expect(
      labelAddressOutcome({ recipient: "Maria Souza", postalCode: "01310-100" }).message,
    ).toContain("Não encontramos o endereço");
  });

  it("tells the recipient and address were filled when the label had all of it", () => {
    const outcome = labelAddressOutcome({
      recipient: "Maria Souza",
      street: "Avenida Paulista",
      number: "1000",
      neighborhood: "Bela Vista",
      city: "São Paulo",
      state: "SP",
      postalCode: "01310-100",
    });

    expect(outcome).toMatchObject({ filled: true, complete: true });
  });
});
