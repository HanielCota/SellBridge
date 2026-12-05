import type { ShopeeAttributeQuestion } from "@sellbridge/marketplaces";
import { describe, expect, it } from "vitest";
import {
  answerQuestion,
  answersToSend,
  type ShopeeAnswerDraft,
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

function chosen(attributeId: number, valueId: number): ShopeeAnswerDraft {
  return { attributeId, valueId, text: null, suggested: false };
}

describe("unansweredQuestions", () => {
  it("lists a question with no answer as unanswered", () => {
    expect(unansweredQuestions([RADIO], [])).toEqual([RADIO]);
  });

  it("treats an option from another list as unanswered", () => {
    expect(unansweredQuestions([RADIO], [chosen(41, 999)])).toEqual([RADIO]);
  });

  it("treats a blank typed answer as unanswered", () => {
    const blank = { attributeId: 52, valueId: null, text: "   ", suggested: false };

    expect(unansweredQuestions([MATERIAL], [blank])).toEqual([MATERIAL]);
  });

  it("accepts a chosen option", () => {
    expect(unansweredQuestions([RADIO], [chosen(41, 502)])).toEqual([]);
  });
});

describe("withSuggestedAnswers", () => {
  it("marks Shopee's suggested option as a suggestion", () => {
    const suggested = { ...RADIO, suggestedValueId: 502 };

    expect(withSuggestedAnswers([suggested], [])).toEqual([
      { attributeId: 41, valueId: 502, text: null, suggested: true },
    ]);
  });

  it("keeps the reseller's own answer over the suggestion", () => {
    const suggested = { ...RADIO, suggestedValueId: 502 };

    expect(withSuggestedAnswers([suggested], [chosen(41, 501)])).toEqual([chosen(41, 501)]);
  });

  it("clears an earlier suggestion once the new category suggests nothing", () => {
    const earlier = withSuggestedAnswers([{ ...RADIO, suggestedValueId: 502 }], []);

    const now = withSuggestedAnswers([RADIO], earlier);

    expect(unansweredQuestions([RADIO], now)).toEqual([RADIO]);
  });

  it("keeps the reseller's own answer when the category changes", () => {
    const now = withSuggestedAnswers([RADIO], [chosen(41, 502)]);

    expect(now).toEqual([chosen(41, 502)]);
  });
});

describe("answersToSend", () => {
  it("drops answers to questions no longer asked, the suggestion flag and stray spaces", () => {
    const answers: ShopeeAnswerDraft[] = [
      { attributeId: 41, valueId: 502, text: null, suggested: true },
      { attributeId: 52, valueId: null, text: " Algodão ", suggested: false },
      chosen(77, 3),
    ];

    expect(answersToSend([RADIO, MATERIAL], answers)).toEqual([
      { attributeId: 41, valueId: 502, text: null },
      { attributeId: 52, valueId: null, text: "Algodão" },
    ]);
  });
});

describe("answerQuestion", () => {
  it("replaces the earlier answer with the reseller's own", () => {
    const answers = [{ attributeId: 41, valueId: 502, text: null, suggested: true }];

    expect(answerQuestion(answers, { attributeId: 41, valueId: 501, text: null })).toEqual([
      chosen(41, 501),
    ]);
  });
});
