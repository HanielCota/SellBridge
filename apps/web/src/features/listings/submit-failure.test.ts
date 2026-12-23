import { describe, expect, it } from "vitest";
import { type ListingFormValues } from "./listing-form-schema";
import { failureToShow } from "./submit-failure";

const values: ListingFormValues = {
  title: "Blusa canelada verde",
  description: "Blusa de tricô canelada, tamanho único.",
  price: "49,90",
  priceChoice: "custom",
  storeConnectionIds: ["store"],
  aiPhotos: [],
  ownCoverFile: null,
  shopeeAnswers: [],
};
const failure = { message: "Responda o que a Shopee pede antes de publicar.", values };

describe("failureToShow", () => {
  it("keeps the refusal while the listing is the one refused", () => {
    expect(failureToShow(failure, values)).toBe(failure.message);
  });

  it("drops the refusal once she answers what was missing", () => {
    const answered = {
      ...values,
      shopeeAnswers: [{ attributeId: 1, valueId: 2, text: null, suggested: false }],
    };

    expect(failureToShow(failure, answered)).toBeNull();
  });

  it("drops the refusal once she charges another price", () => {
    expect(failureToShow(failure, { ...values, price: "59,90" })).toBeNull();
  });

  it("keeps the refusal when leaving the field only tidies the same price", () => {
    const refused = { ...failure, values: { ...values, price: "50" } };

    expect(failureToShow(refused, { ...refused.values, price: "50,00" })).toBe(failure.message);
  });

  it("drops the refusal of her own photo once she sends another or goes back to the AI cover", () => {
    const refused = { ...failure, values: { ...values, ownCoverFile: "first.jpg" } };

    expect(failureToShow(refused, { ...values, ownCoverFile: "second.jpg" })).toBeNull();
    expect(failureToShow(refused, values)).toBeNull();
  });

  it("keeps the refusal when only the AI cover arrives", () => {
    const withCover = { ...values, aiPhotos: [{ position: 0, draftId: "cover" }] };

    expect(failureToShow(failure, withCover)).toBe(failure.message);
  });
});
