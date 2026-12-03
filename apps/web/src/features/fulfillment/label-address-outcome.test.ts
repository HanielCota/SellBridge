import { describe, expect, it } from "vitest";
import { labelAddressOutcome } from "./label-address-outcome";

describe("labelAddressOutcome", () => {
  it("fills nothing when the label had no address", () => {
    expect(labelAddressOutcome({})).toMatchObject({ filled: false, complete: false });
  });

  it("asks to complete the address when part of it was missing", () => {
    const outcome = labelAddressOutcome({ recipient: "Maria Souza", postalCode: "01310-100" });

    expect(outcome).toMatchObject({ filled: true, complete: false });
    expect(outcome.message).toContain("Complete o que faltar");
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
