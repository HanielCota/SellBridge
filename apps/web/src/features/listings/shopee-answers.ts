import type { ShopeeAttributeQuestion } from "@sellbridge/marketplaces";
import type { ShopeeAttributeAnswer } from "@sellbridge/shared/shopee-attributes";

/**
 * An answer on screen: `suggested` while it is the answer we marked, until the reseller picks
 * one herself. A suggestion only holds for the category that made it.
 */
export type ShopeeAnswerDraft = ShopeeAttributeAnswer & { readonly suggested: boolean };

/** The answer given to one question, when it is still one Shopee takes for it. */
export function answerOf(
  question: ShopeeAttributeQuestion,
  answers: readonly ShopeeAnswerDraft[],
): ShopeeAnswerDraft | null {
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

function suggestionFor(question: ShopeeAttributeQuestion): ShopeeAnswerDraft | null {
  if (question.suggestedValueId !== null) {
    return {
      attributeId: question.attributeId,
      valueId: question.suggestedValueId,
      text: null,
      suggested: true,
    };
  }
  if (question.suggestedText !== null) {
    return {
      attributeId: question.attributeId,
      valueId: null,
      text: question.suggestedText,
      suggested: true,
    };
  }
  return null;
}

function isCurrentSuggestion(answer: ShopeeAnswerDraft, question: ShopeeAttributeQuestion) {
  const suggestion = suggestionFor(question);
  return (
    suggestion !== null && suggestion.valueId === answer.valueId && suggestion.text === answer.text
  );
}

/**
 * The answers for the questions asked now: the reseller's own stay, our earlier suggestions give
 * way to what Shopee suggests for this category (or to nothing), and unanswered ones get it.
 */
export function withSuggestedAnswers(
  questions: readonly ShopeeAttributeQuestion[],
  answers: readonly ShopeeAnswerDraft[],
): ShopeeAnswerDraft[] {
  const asked = new Map(questions.map((question) => [question.attributeId, question]));
  const kept = answers.filter((answer) => {
    const question = asked.get(answer.attributeId);
    return !answer.suggested || (question !== undefined && isCurrentSuggestion(answer, question));
  });
  const suggested = questions.flatMap((question) => {
    const suggestion = answerOf(question, kept) === null ? suggestionFor(question) : null;
    return suggestion === null ? [] : [suggestion];
  });
  const replaced = new Set(suggested.map((answer) => answer.attributeId));
  return [...kept.filter((answer) => !replaced.has(answer.attributeId)), ...suggested];
}

/** Whether two answer lists say the same, so a refresh does not loop on equal lists. */
export function sameAnswers(
  first: readonly ShopeeAnswerDraft[],
  second: readonly ShopeeAnswerDraft[],
): boolean {
  return (
    first.length === second.length &&
    first.every((answer) =>
      second.some(
        (other) =>
          other.attributeId === answer.attributeId &&
          other.valueId === answer.valueId &&
          other.text === answer.text &&
          other.suggested === answer.suggested,
      ),
    )
  );
}

/** Only the answers to the questions asked now, each valid for its question, as Shopee takes them. */
export function answersToSend(
  questions: readonly ShopeeAttributeQuestion[],
  answers: readonly ShopeeAnswerDraft[],
): ShopeeAttributeAnswer[] {
  return questions.flatMap((question) => {
    const answer = answerOf(question, answers);
    if (answer === null) {
      return [];
    }
    return [
      {
        attributeId: answer.attributeId,
        valueId: answer.valueId,
        text: answer.text === null ? null : answer.text.trim(),
      },
    ];
  });
}

export function unansweredQuestions(
  questions: readonly ShopeeAttributeQuestion[],
  answers: readonly ShopeeAnswerDraft[],
): ShopeeAttributeQuestion[] {
  return questions.filter((question) => answerOf(question, answers) === null);
}

/** Sets the reseller's own answer to one question, replacing what was there. */
export function answerQuestion(
  answers: readonly ShopeeAnswerDraft[],
  answer: ShopeeAttributeAnswer,
): ShopeeAnswerDraft[] {
  return [
    ...answers.filter((given) => given.attributeId !== answer.attributeId),
    { ...answer, suggested: false },
  ];
}

/** The id of the first question's field, to take the reseller there when one is unanswered. */
export function shopeeQuestionFieldId(idPrefix: string, attributeId: number): string {
  return `${idPrefix}-${attributeId}`;
}
