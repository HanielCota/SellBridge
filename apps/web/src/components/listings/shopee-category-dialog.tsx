import type { ListingOverviewRow } from "@sellbridge/database/repositories";
import type { ShopeeAttributeQuestion, ShopeeCategoryOption } from "@sellbridge/marketplaces";
import { isShopeeCategoryRefusal } from "@sellbridge/shared/shopee-attributes";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ErrorState } from "@/components/feedback/error-state";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  answersToSend,
  type ShopeeAnswerDraft,
  unansweredQuestions,
} from "@/features/listings/shopee-answers";
import {
  getListingShopeeCategories,
  pickShopeeCategoryAndRetryListing,
} from "@/features/listings/shopee-questions.functions";
import { listingShopeeQuestionsQueryOptions } from "@/features/listings/shopee-questions.queries";
import { errorMessage } from "@/lib/errors";
import { ShopeeCategoryPicker } from "./shopee-category-picker";
import {
  ShopeeQuestionList,
  shopeeQuestionFieldId,
  useSuggestedShopeeAnswers,
} from "./shopee-questions";

const ID_PREFIX = "shopee-category-answer";
const PICK_FIRST = "Escolha uma categoria da lista antes de publicar.";

type PickingListing = Pick<ListingOverviewRow, "listingId" | "stores">;

/** Whether a Shopee store refused the listing because it has no category to go in. */
export function needsShopeeCategory(listing: PickingListing): boolean {
  return listing.stores.some(
    (store) =>
      store.marketplace === "shopee" &&
      store.status === "error" &&
      isShopeeCategoryRefusal(store.errorReason),
  );
}

interface CategoryPick {
  readonly categoryId: number;
  readonly answers: ShopeeAnswerDraft[];
  readonly questions: readonly ShopeeAttributeQuestion[];
}

function usePickCategory(listingId: string, onSaved: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ categoryId, answers, questions }: CategoryPick) =>
      pickShopeeCategoryAndRetryListing({
        data: { listingId, categoryId, answers: answersToSend(questions, answers) },
      }),
    onSuccess: async ({ retried }) => {
      toast.success(
        retried > 0
          ? "Categoria salva. Estamos publicando na Shopee de novo."
          : "Categoria salva. Toque em Tentar de novo para publicar.",
      );
      await queryClient.invalidateQueries({ queryKey: ["listings"] });
      onSaved();
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
}

/** What Shopee asks in the category just picked, so the publication goes out complete. */
function CategoryQuestions({
  listingId,
  categoryId,
  answers,
  showErrors,
  onChange,
}: {
  readonly listingId: string;
  readonly categoryId: number;
  readonly answers: readonly ShopeeAnswerDraft[];
  readonly showErrors: boolean;
  readonly onChange: (answers: ShopeeAnswerDraft[]) => void;
}) {
  const query = useQuery(listingShopeeQuestionsQueryOptions(listingId, categoryId));
  useSuggestedShopeeAnswers(query.data, answers, onChange);
  if (query.isError) {
    return (
      <ErrorState
        message={`Não deu para ver o que a Shopee pede nesta categoria. ${errorMessage(query.error)}`}
        onRetry={() => void query.refetch()}
      />
    );
  }
  if (query.data === undefined) {
    return (
      <div className="grid gap-2" aria-live="polite">
        <p className="text-sm text-muted-foreground">Vendo o que a Shopee pede nesta categoria…</p>
        <Skeleton className="h-11 w-full rounded-2xl" />
      </div>
    );
  }
  if (query.data.length === 0) {
    return null;
  }
  return (
    <section aria-labelledby="shopee-category-questions" className="grid gap-3">
      <h3 id="shopee-category-questions" className="text-sm font-semibold">
        A Shopee precisa saber
      </h3>
      <ShopeeQuestionList
        idPrefix={ID_PREFIX}
        questions={query.data}
        answers={answers}
        showErrors={showErrors}
        onChange={onChange}
      />
    </section>
  );
}

/** The form's state: the category picked, the answers in it, and the send. */
function useCategoryForm(listingId: string, onDone: () => void) {
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState<ShopeeCategoryOption | null>(null);
  const [answers, setAnswers] = useState<ShopeeAnswerDraft[]>([]);
  const [triedToSend, setTriedToSend] = useState(false);
  const mutation = usePickCategory(listingId, onDone);

  function pick(option: ShopeeCategoryOption) {
    setPicked(option);
    setAnswers([]);
    setTriedToSend(false);
  }

  function send() {
    setTriedToSend(true);
    if (mutation.isPending || picked === null) {
      return;
    }
    const questions = queryClient.getQueryData(
      listingShopeeQuestionsQueryOptions(listingId, picked.categoryId).queryKey,
    );
    if (questions === undefined) {
      return;
    }
    const [first] = unansweredQuestions(questions, answers);
    if (first !== undefined) {
      document.getElementById(shopeeQuestionFieldId(ID_PREFIX, first.attributeId))?.focus();
      return;
    }
    mutation.mutate({ categoryId: picked.categoryId, answers, questions });
  }

  return { picked, pick, answers, setAnswers, triedToSend, send, sending: mutation.isPending };
}

function CategoryForm({ listingId, onDone }: { listingId: string; onDone: () => void }) {
  const { picked, pick, answers, setAnswers, triedToSend, send, sending } = useCategoryForm(
    listingId,
    onDone,
  );

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    send();
  }

  return (
    <form className="grid gap-5" onSubmit={handleSubmit} noValidate>
      <ShopeeCategoryPicker
        search={{
          key: ["listing", listingId],
          find: (text) => getListingShopeeCategories({ data: { listingId, text } }),
        }}
        value={picked}
        error={triedToSend && picked === null ? PICK_FIRST : null}
        onChange={pick}
      />
      {picked === null ? null : (
        <CategoryQuestions
          listingId={listingId}
          categoryId={picked.categoryId}
          answers={answers}
          showErrors={triedToSend}
          onChange={setAnswers}
        />
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancelar
        </Button>
        <Button type="submit" disabled={sending}>
          {sending ? "Publicando…" : "Publicar de novo"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** "Escolher categoria": the reseller says where the product goes on Shopee and publishes again. */
function ShopeeCategoryDialog({
  open,
  onOpenChange,
  listingId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  listingId: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-5 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-lg">Escolha a categoria na Shopee</DialogTitle>
          <DialogDescription>
            A Shopee não achou sozinha onde este produto fica. Escolha a categoria e publicamos de
            novo. Guardamos a escolha para as próximas vezes.
          </DialogDescription>
        </DialogHeader>
        {open ? <CategoryForm listingId={listingId} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

/** The refused card's main action when Shopee found no category for the product. */
export function ShopeeCategoryButton({
  listing,
  className,
}: {
  listing: PickingListing;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="destructive"
        size="sm"
        className={className}
        onClick={() => setOpen(true)}
      >
        Escolher categoria
      </Button>
      <ShopeeCategoryDialog open={open} onOpenChange={setOpen} listingId={listing.listingId} />
    </>
  );
}
