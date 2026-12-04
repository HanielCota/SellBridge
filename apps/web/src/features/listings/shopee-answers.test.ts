import type { ShopeeAttributeQuestion } from "@sellbridge/marketplaces";
import { describe, expect, it } from "vitest";
import {
  answerQuestion,
  answersToSend,
  unansweredQuestions,
  withSuggestedAnswers,
} from "./shopee-answers";

const RADIO: ShopeeAttributeQuestion = {
  attributeId: 41,
  label: "Contém Bluetooth, Wi-fi e/ou Tecnologia de Radio Frequência?",
  kind: "choice",
  options: [
    { valueId: 501, label: "Sim" },
    { valueId: 502, label: "Não" },
  ],
  suggestedValueId: null,
  suggestedText: null,
};
const MATERIAL: ShopeeAttributeQuestion = {
  attributeId: 52,
  label: "Material",
  kind: "text",
  options: [],
  suggestedValueId: null,
  suggestedText: null,
};

describe("unansweredQuestions", () => {
  it("lists a question with no answer as unanswered", () => {
    expect(unansweredQuestions([RADIO], [])).toEqual([RADIO]);
  });

  it("treats an option from another list as unanswered", () => {
    const answers = [{ attributeId: 41, valueId: 999, text: null }];

    expect(unansweredQuestions([RADIO], answers)).toEqual([RADIO]);
  });

  it("treats a blank typed answer as unanswered", () => {
    const answers = [{ attributeId: 52, valueId: null, text: "   " }];

    expect(unansweredQuestions([MATERIAL], answers)).toEqual([MATERIAL]);
  });

  it("accepts a chosen option", () => {
    const answers = [{ attributeId: 41, valueId: 502, text: null }];

    expect(unansweredQuestions([RADIO], answers)).toEqual([]);
  });
});

describe("withSuggestedAnswers", () => {
  it("fills in Shopee's suggested option", () => {
    const suggested = { ...RADIO, suggestedValueId: 502 };

    expect(withSuggestedAnswers([suggested], [])).toEqual([
      { attributeId: 41, valueId: 502, text: null },
    ]);
  });

  it("keeps the reseller's own answer over the suggestion", () => {
    const suggested = { ...RADIO, suggestedValueId: 502 };
    const answers = [{ attributeId: 41, valueId: 501, text: null }];

    expect(withSuggestedAnswers([suggested], answers)).toEqual(answers);
  });
});

describe("answersToSend", () => {
  it("drops answers to questions no longer asked and trims typed answers", () => {
    const answers = [
      { attributeId: 41, valueId: 502, text: null },
      { attributeId: 52, valueId: null, text: " Algodão " },
      { attributeId: 77, valueId: 3, text: null },
    ];

    expect(answersToSend([RADIO, MATERIAL], answers)).toEqual([
      { attributeId: 41, valueId: 502, text: null },
      { attributeId: 52, valueId: null, text: "Algodão" },
    ]);
  });
});

describe("answerQuestion", () => {
  it("replaces the earlier answer to the same question", () => {
    const answers = [{ attributeId: 41, valueId: 502, text: null }];

    expect(answerQuestion(answers, { attributeId: 41, valueId: 501, text: null })).toEqual([
      { attributeId: 41, valueId: 501, text: null },
    ]);
  });
});
