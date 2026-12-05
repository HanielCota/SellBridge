import type { ShopeeAttributeQuestion } from "@sellbridge/marketplaces";
import { SHOPEE_ATTRIBUTE_TEXT_MAX_LENGTH } from "@sellbridge/shared/shopee-attributes";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { TextField } from "@/components/form/form-field";
import { MarketplaceMark } from "@/components/stores/marketplace-mark";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  answerOf,
  answerQuestion,
  sameAnswers,
  type ShopeeAnswerDraft,
  withSuggestedAnswers,
} from "@/features/listings/shopee-answers";
import { productShopeeQuestionsQueryOptions } from "@/features/listings/shopee-questions.queries";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { cn } from "@/lib/utils";

/** More options than this go in a list to pick from instead of side-by-side choices. */
const MAX_CHOICES_SHOWN = 6;
/** Typing the title asks Shopee again only once the reseller pauses. */
const TITLE_PAUSE_IN_MS = 800;

const MISSING_CHOICE = "Escolha uma resposta. Sem ela a Shopee recusa o anúncio.";
const MISSING_TEXT = "Escreva a resposta. Sem ela a Shopee recusa o anúncio.";

/** The id of the first question's field, to take the reseller there when one is unanswered. */
export function shopeeQuestionFieldId(idPrefix: string, attributeId: number): string {
  return `${idPrefix}-${attributeId}`;
}

function ChoiceOptions({
  id,
  question,
  selected,
  onSelect,
}: {
  readonly id: string;
  readonly question: ShopeeAttributeQuestion;
  readonly selected: number | null;
  readonly onSelect: (valueId: number) => void;
}) {
  if (question.options.length > MAX_CHOICES_SHOWN) {
    return (
      <Select
        value={selected === null ? "" : String(selected)}
        onValueChange={(value) => onSelect(Number(value))}
      >
        <SelectTrigger id={id} aria-label={question.label} className="h-11 w-full">
          <SelectValue placeholder="Escolha uma opção" />
        </SelectTrigger>
        <SelectContent>
          {question.options.map((option) => (
            <SelectItem key={option.valueId} value={String(option.valueId)}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  return (
    <div className="grid grid-cols-2 gap-2">
      {question.options.map((option, index) => (
        <label
          key={option.valueId}
          className={cn(
            "flex min-h-11 cursor-pointer items-center gap-2 rounded-2xl border border-field-border bg-field px-3 py-2 text-sm font-medium transition-[border-color,background-color] duration-200",
            "has-checked:border-brand-strong has-checked:bg-brand/5 dark:has-checked:border-brand",
            "has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
          )}
        >
          <input
            id={index === 0 ? id : undefined}
            type="radio"
            name={id}
            checked={selected === option.valueId}
            onChange={() => onSelect(option.valueId)}
            className="size-4 accent-brand-strong"
          />
          {option.label}
        </label>
      ))}
    </div>
  );
}

function SuggestionNote({
  question,
  answer,
}: {
  readonly question: ShopeeAttributeQuestion;
  readonly answer: ShopeeAnswerDraft | null;
}) {
  const suggested = question.options.find((option) => option.valueId === question.suggestedValueId);
  if (suggested === undefined || answer?.valueId !== suggested.valueId) {
    return null;
  }
  return (
    <p className="text-xs text-muted-foreground">
      Já deixamos marcado “{suggested.label}”. Confira: se não for o caso do seu produto, troque.
    </p>
  );
}

function ShopeeQuestion({
  idPrefix,
  question,
  answers,
  showErrors,
  onChange,
}: {
  readonly idPrefix: string;
  readonly question: ShopeeAttributeQuestion;
  readonly answers: readonly ShopeeAnswerDraft[];
  readonly showErrors: boolean;
  readonly onChange: (answers: ShopeeAnswerDraft[]) => void;
}) {
  const id = shopeeQuestionFieldId(idPrefix, question.attributeId);
  const answer = answerOf(question, answers);
  const errorId = `${id}-error`;
  if (question.kind === "text") {
    const typed = answers.find((given) => given.attributeId === question.attributeId)?.text ?? "";
    return (
      <TextField
        id={id}
        label={question.label}
        value={typed}
        maxLength={SHOPEE_ATTRIBUTE_TEXT_MAX_LENGTH}
        errors={showErrors && answer === null ? [MISSING_TEXT] : []}
        onValueChange={(text) =>
          onChange(
            answerQuestion(answers, { attributeId: question.attributeId, valueId: null, text }),
          )
        }
      />
    );
  }
  const missing = showErrors && answer === null;
  return (
    <fieldset className="grid gap-2" aria-describedby={missing ? errorId : undefined}>
      <legend className="mb-2 text-sm font-medium">{question.label}</legend>
      <ChoiceOptions
        id={id}
        question={question}
        selected={answer?.valueId ?? null}
        onSelect={(valueId) =>
          onChange(
            answerQuestion(answers, { attributeId: question.attributeId, valueId, text: null }),
          )
        }
      />
      <SuggestionNote question={question} answer={answer} />
      {missing ? (
        <p id={errorId} role="alert" className="text-sm text-destructive">
          {MISSING_CHOICE}
        </p>
      ) : null}
    </fieldset>
  );
}

/** Shopee's mandatory questions for one product, each a required field. */
export function ShopeeQuestionList({
  idPrefix,
  questions,
  answers,
  showErrors,
  onChange,
}: {
  readonly idPrefix: string;
  readonly questions: readonly ShopeeAttributeQuestion[];
  readonly answers: readonly ShopeeAnswerDraft[];
  readonly showErrors: boolean;
  readonly onChange: (answers: ShopeeAnswerDraft[]) => void;
}) {
  return (
    <div className="grid gap-5">
      {questions.map((question) => (
        <ShopeeQuestion
          key={question.attributeId}
          idPrefix={idPrefix}
          question={question}
          answers={answers}
          showErrors={showErrors}
          onChange={onChange}
        />
      ))}
    </div>
  );
}

/** Fills in Shopee's suggestions once its questions arrive, without touching what was answered. */
export function useSuggestedShopeeAnswers(
  questions: readonly ShopeeAttributeQuestion[] | undefined,
  answers: readonly ShopeeAnswerDraft[],
  onChange: (answers: ShopeeAnswerDraft[]) => void,
) {
  useEffect(() => {
    if (questions === undefined) {
      return;
    }
    const suggested = withSuggestedAnswers(questions, answers);
    if (!sameAnswers(suggested, answers)) {
      onChange(suggested);
    }
  }, [questions, answers, onChange]);
}

/** While Shopee is asked, or when it could not be: publishing is never held up by the check. */
function ShopeeQuestionsPending({ failed }: { readonly failed: boolean }) {
  if (failed) {
    return (
      <p className="rounded-2xl bg-muted px-3 py-2 text-sm text-muted-foreground">
        Não deu para ver agora o que a Shopee pede. Pode publicar: se ela pedir alguma informação, a
        publicação mostra o botão “Completar e publicar”.
      </p>
    );
  }
  return (
    <div className="grid gap-2" aria-live="polite">
      <p className="text-sm text-muted-foreground">Vendo o que a Shopee pede para este produto…</p>
      <Skeleton className="h-11 w-full rounded-2xl" />
    </div>
  );
}

/**
 * "A Shopee precisa saber" on the publish screen: what Shopee asks that the product sheet does
 * not answer, as required fields. A failed check never blocks publishing: the card asks later.
 */
export function ShopeeQuestionsSection({
  productId,
  storeConnectionId,
  title,
  answers,
  showErrors,
  onChange,
}: {
  readonly productId: string;
  readonly storeConnectionId: string;
  readonly title: string;
  readonly answers: readonly ShopeeAnswerDraft[];
  readonly showErrors: boolean;
  readonly onChange: (answers: ShopeeAnswerDraft[]) => void;
}) {
  const pausedTitle = useDebouncedValue(title.trim(), TITLE_PAUSE_IN_MS);
  const query = useQuery({
    ...productShopeeQuestionsQueryOptions({ productId, storeConnectionId, title: pausedTitle }),
    enabled: pausedTitle !== "",
    // A new title keeps the questions on screen while Shopee is asked again.
    placeholderData: keepPreviousData,
  });
  useSuggestedShopeeAnswers(query.data, answers, onChange);

  if (pausedTitle === "") {
    return null;
  }
  if (query.data === undefined) {
    return <ShopeeQuestionsPending failed={query.isError} />;
  }
  if (query.data.length === 0) {
    return null;
  }
  return (
    <section aria-labelledby="shopee-questions-title" className="grid gap-4">
      <div className="flex items-center gap-2">
        <MarketplaceMark marketplace="shopee" className="size-6 rounded-md" />
        <h3 id="shopee-questions-title" className="text-sm font-semibold">
          A Shopee precisa saber
        </h3>
      </div>
      <ShopeeQuestionList
        idPrefix="shopee-question"
        questions={query.data}
        answers={answers}
        showErrors={showErrors}
        onChange={onChange}
      />
    </section>
  );
}
