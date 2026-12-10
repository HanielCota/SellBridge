import type { ShopeeAttributeQuestion, ShopeeCategoryOption } from "@sellbridge/marketplaces";
import {
  isShopeeCategoryRefusal,
  SHOPEE_ATTRIBUTE_TEXT_MAX_LENGTH,
} from "@sellbridge/shared/shopee-attributes";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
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
import {
  getProductShopeeCategories,
  pickProductShopeeCategoryForListing,
} from "@/features/listings/shopee-questions.functions";
import { productShopeeQuestionsQueryOptions } from "@/features/listings/shopee-questions.queries";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { categoryName, ShopeeCategoryPicker } from "./shopee-category-picker";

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

interface ProductOnStore {
  readonly productId: string;
  readonly storeConnectionId: string;
  readonly title: string;
}

function usePickProductCategory(
  product: ProductOnStore,
  onSaved: (option: ShopeeCategoryOption) => void,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (option: ShopeeCategoryOption) =>
      pickProductShopeeCategoryForListing({ data: { ...product, categoryId: option.categoryId } }),
    onSuccess: async (_saved, option) => {
      await queryClient.invalidateQueries({ queryKey: ["shopee-questions", "product"] });
      onSaved(option);
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
}

/**
 * Shopee suggested no category for the product: the reseller picks it here, it is kept for the
 * product, and the section then shows what Shopee asks in it.
 */
function ShopeeCategoryChoice({
  product,
  onPicked,
}: {
  readonly product: ProductOnStore;
  readonly onPicked: (option: ShopeeCategoryOption) => void;
}) {
  const [picked, setPicked] = useState<ShopeeCategoryOption | null>(null);
  const mutation = usePickProductCategory(product, onPicked);
  return (
    <div className="grid gap-3">
      <p className="text-sm">
        A Shopee não achou sozinha a categoria deste produto. Escolha abaixo: guardamos para as
        próximas publicações dele.
      </p>
      <ShopeeCategoryPicker
        search={{
          key: ["product", product.productId, product.storeConnectionId],
          find: (text) =>
            getProductShopeeCategories({
              data: {
                productId: product.productId,
                storeConnectionId: product.storeConnectionId,
                text,
              },
            }),
        }}
        value={picked}
        error={null}
        onChange={(option) => {
          setPicked(option);
          mutation.mutate(option);
        }}
      />
      {mutation.isPending ? (
        <p className="text-sm text-muted-foreground" aria-live="polite">
          Salvando a categoria…
        </p>
      ) : null}
    </div>
  );
}

/** The category just picked, with the way back to the list. */
function ChosenCategory({
  option,
  onChange,
}: {
  readonly option: ShopeeCategoryOption;
  readonly onChange: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-muted px-3 py-2">
      <p className="min-w-0 flex-1 text-sm" aria-live="polite">
        Categoria na Shopee: <span className="font-medium">{categoryName(option)}</span>
        <span className="block text-xs text-muted-foreground">{option.path.join(" › ")}</span>
      </p>
      <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={onChange}>
        Trocar
      </Button>
    </div>
  );
}

function ShopeeSection({ children }: { readonly children: ReactNode }) {
  return (
    <section aria-labelledby="shopee-questions-title" className="grid gap-4">
      <div className="flex items-center gap-2">
        <MarketplaceMark marketplace="shopee" className="size-6 rounded-md" />
        <h3 id="shopee-questions-title" className="text-sm font-semibold">
          A Shopee precisa saber
        </h3>
      </div>
      {children}
    </section>
  );
}

function useProductShopeeQuestions(product: ProductOnStore) {
  return useQuery({
    ...productShopeeQuestionsQueryOptions(product),
    enabled: product.title !== "",
    // A new title keeps the questions on screen while Shopee is asked again.
    placeholderData: keepPreviousData,
  });
}

/**
 * "A Shopee precisa saber" on the publish screen: what Shopee asks that the product sheet does
 * not answer, as required fields, and the category to pick when Shopee suggests none. A failed
 * check never blocks publishing: the card asks later.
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
  const product = {
    productId,
    storeConnectionId,
    title: useDebouncedValue(title.trim(), TITLE_PAUSE_IN_MS),
  };
  const query = useProductShopeeQuestions(product);
  useSuggestedShopeeAnswers(query.data, answers, onChange);
  const [chosen, setChosen] = useState<ShopeeCategoryOption | null>(null);
  const [changingCategory, setChangingCategory] = useState(false);
  const needsCategory = query.isError && isShopeeCategoryRefusal(errorMessage(query.error));

  if (product.title === "") {
    return null;
  }
  if (needsCategory || changingCategory) {
    const pick = (option: ShopeeCategoryOption) => {
      setChosen(option);
      setChangingCategory(false);
    };
    return (
      <ShopeeSection>
        <ShopeeCategoryChoice product={product} onPicked={pick} />
      </ShopeeSection>
    );
  }
  if (query.data === undefined) {
    return <ShopeeQuestionsPending failed={query.isError} />;
  }
  if (query.data.length === 0 && chosen === null) {
    return null;
  }
  return (
    <ShopeeSection>
      {chosen === null ? null : (
        <ChosenCategory option={chosen} onChange={() => setChangingCategory(true)} />
      )}
      <ShopeeQuestionList
        idPrefix="shopee-question"
        questions={query.data}
        answers={answers}
        showErrors={showErrors}
        onChange={onChange}
      />
    </ShopeeSection>
  );
}
