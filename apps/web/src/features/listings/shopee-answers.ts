import type { ShopeeAttributeQuestion } from "@sellbridge/marketplaces";
import type { ShopeeAttributeAnswer } from "@sellbridge/shared/shopee-attributes";

/** The answer given to one question, when it is still one Shopee takes for it. */
export function answerOf(
  question: ShopeeAttributeQuestion,
  answers: readonly ShopeeAttributeAnswer[],
): ShopeeAttributeAnswer | null {
  const answer = answers.find((candidate) => candidate.attributeId === question.attributeId);
  if (answer === undefined) {
    return null;
  }
  if (question.kind === "choice") {
    const listed = question.options.some((option) => option.valueId === answer.valueId);
    return listed ? answer : null;
  }
  return answer.text !== null && answer.text.trim() !== "" ? answer : null;
}

/** The answers with Shopee's suggestion filled in where the reseller has not answered yet. */
export function withSuggestedAnswers(
  questions: readonly ShopeeAttributeQuestion[],
  answers: readonly ShopeeAttributeAnswer[],
): ShopeeAttributeAnswer[] {
  const suggested = questions.flatMap((question): ShopeeAttributeAnswer[] => {
    if (answerOf(question, answers) !== null) {
      return [];
    }
    if (question.suggestedValueId !== null) {
      return [
        { attributeId: question.attributeId, valueId: question.suggestedValueId, text: null },
      ];
    }
    if (question.suggestedText !== null) {
      return [{ attributeId: question.attributeId, valueId: null, text: question.suggestedText }];
    }
    return [];
  });
  const replaced = new Set(suggested.map((answer) => answer.attributeId));
  return [...answers.filter((answer) => !replaced.has(answer.attributeId)), ...suggested];
}

/** Only the answers to the questions asked now, each valid for its question. */
export function answersToSend(
  questions: readonly ShopeeAttributeQuestion[],
  answers: readonly ShopeeAttributeAnswer[],
): ShopeeAttributeAnswer[] {
  return questions.flatMap((question) => {
    const answer = answerOf(question, answers);
    if (answer === null) {
      return [];
    }
    return [{ ...answer, text: answer.text === null ? null : answer.text.trim() }];
  });
}

export function unansweredQuestions(
  questions: readonly ShopeeAttributeQuestion[],
  answers: readonly ShopeeAttributeAnswer[],
): ShopeeAttributeQuestion[] {
  return questions.filter((question) => answerOf(question, answers) === null);
}

/** Sets the reseller's answer to one question, replacing what was there. */
export function answerQuestion(
  answers: readonly ShopeeAttributeAnswer[],
  answer: ShopeeAttributeAnswer,
): ShopeeAttributeAnswer[] {
  return [...answers.filter((given) => given.attributeId !== answer.attributeId), answer];
}
