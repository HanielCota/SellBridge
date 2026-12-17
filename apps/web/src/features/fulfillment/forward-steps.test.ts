import { describe, expect, it } from "vitest";
import type { DeliveryAddress } from "@sellbridge/shared/schemas";
import {
  addressLines,
  addressReady,
  fetchesLabelOnOpen,
  forwardSteps,
  initialForwardStep,
  nextForwardStep,
  previousForwardStep,
  recipientReady,
  shownForwardSteps,
} from "./forward-steps";

const COMPLETE: DeliveryAddress = {
  recipient: "Maria Souza",
  postalCode: "01310100",
  street: "Avenida Paulista",
  number: "1000",
  complement: "Apto 12",
  neighborhood: "Bela Vista",
  city: "São Paulo",
  state: "SP",
};

describe("forwardSteps", () => {
  it("starts with the label for marketplaces whose label the site fetches", () => {
    expect(forwardSteps("shopee")).toEqual(["label", "recipient", "address", "items", "send"]);
    expect(forwardSteps("mercado_livre")[0]).toBe("label");
    expect(forwardSteps("tiktok_shop")[0]).toBe("label");
  });

  it("skips the label for an order without a marketplace", () => {
    expect(forwardSteps(null)).toEqual(["recipient", "address", "items", "send"]);
  });

  it("opens on the products when a sold item still has to be tied to one", () => {
    const steps = forwardSteps("shopee", true);

    expect(steps).toEqual(["items", "label", "recipient", "address", "send"]);
    expect(initialForwardStep(steps, COMPLETE)).toBe("items");
  });
});

describe("fetchesLabelOnOpen", () => {
  it("reads Mercado Livre and TikTok labels by itself while the address is missing", () => {
    expect(fetchesLabelOnOpen("mercado_livre", false)).toBe(true);
    expect(fetchesLabelOnOpen("tiktok_shop", false)).toBe(true);
  });

  it("waits for the click on Shopee, whose label can schedule the pickup", () => {
    expect(fetchesLabelOnOpen("shopee", false)).toBe(false);
  });

  it("does not fetch when the address is already filled", () => {
    expect(fetchesLabelOnOpen("mercado_livre", true)).toBe(false);
  });
});

describe("initialForwardStep", () => {
  it("opens on the label when the address still has to come from it", () => {
    const empty = { ...COMPLETE, street: "", postalCode: "" };

    expect(initialForwardStep(forwardSteps("shopee"), empty)).toBe("label");
  });

  it("opens on checking the recipient when the marketplace sent a complete address", () => {
    expect(initialForwardStep(forwardSteps("mercado_livre"), COMPLETE)).toBe("recipient");
  });

  it("opens on the recipient when there is no label step", () => {
    expect(initialForwardStep(forwardSteps(null), { ...COMPLETE, street: "" })).toBe("recipient");
  });
});

describe("step readiness", () => {
  it("keeps the recipient apart from the address", () => {
    const noName = { ...COMPLETE, recipient: "" };

    expect(recipientReady(noName)).toBe(false);
    expect(addressReady(noName)).toBe(true);
  });

  it("asks for the address when the CEP is incomplete", () => {
    expect(addressReady({ ...COMPLETE, postalCode: "0131" })).toBe(false);
  });
});

describe("moving between steps", () => {
  it("goes forward and back in order and stops at the ends", () => {
    const steps = forwardSteps("shopee");

    expect(nextForwardStep(steps, "label")).toBe("recipient");
    expect(nextForwardStep(steps, "send")).toBeNull();
    expect(previousForwardStep(steps, "address")).toBe("recipient");
    expect(previousForwardStep(steps, "label")).toBeNull();
  });
});

describe("addressLines", () => {
  it("reads like the address on a parcel", () => {
    expect(addressLines(COMPLETE)).toEqual([
      "Avenida Paulista, 1000 · Apto 12",
      "Bela Vista",
      "São Paulo/SP",
      "CEP 01310-100",
    ]);
  });

  it("leaves out the parts that are still empty", () => {
    const partial = { ...COMPLETE, complement: "", neighborhood: "", postalCode: "" };

    expect(addressLines(partial)).toEqual(["Avenida Paulista, 1000", "São Paulo/SP"]);
  });
});

describe("shownForwardSteps", () => {
  it("skips the label step when the supplier issues the Shopee label", () => {
    const steps = shownForwardSteps(forwardSteps("shopee"), true);

    expect(steps).toEqual(["recipient", "address", "items", "send"]);
    expect(initialForwardStep(steps, COMPLETE)).toBe("recipient");
  });

  it("keeps the label step when the reseller issues the label", () => {
    expect(shownForwardSteps(forwardSteps("shopee"), false)[0]).toBe("label");
  });

  it("drops the label after the products step when a supplier item gets linked", () => {
    expect(shownForwardSteps(forwardSteps("shopee", true), true)).toEqual([
      "items",
      "recipient",
      "address",
      "send",
    ]);
  });
});

describe("address without a district", () => {
  const pickupPoint: DeliveryAddress = { ...COMPLETE, neighborhood: "" };

  it("lets a Shopee order go on without a district", () => {
    expect(addressReady(pickupPoint, "shopee")).toBe(true);
    expect(initialForwardStep(forwardSteps("shopee"), pickupPoint, "shopee")).toBe("recipient");
  });

  it("still asks for the district on other orders", () => {
    expect(addressReady(pickupPoint, "mercado_livre")).toBe(false);
  });
});
