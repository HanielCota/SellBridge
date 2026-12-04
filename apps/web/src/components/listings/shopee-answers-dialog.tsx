import type { ListingOverviewRow } from "@sellbridge/database/repositories";
import type { ShopeeAttributeQuestion } from "@sellbridge/marketplaces";
import type { ShopeeAttributeAnswer } from "@sellbridge/shared/shopee-attributes";
import { isShopeeAttributeRefusal } from "@sellbridge/shared/shopee-attributes";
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
import { answerShopeeAndRetryListing } from "@/features/listings/shopee-questions.functions";
import { listingShopeeQuestionsQueryOptions } from "@/features/listings/shopee-questions.queries";
import { errorMessage } from "@/lib/errors";
import {
  ShopeeQuestionList,
  shopeeQuestionFieldId,
  useSuggestedShopeeAnswers,
} from "./shopee-questions";

const ID_PREFIX = "shopee-answer";

type AnsweredListing = Pick<ListingOverviewRow, "listingId" | "stores">;

/** Whether a Shopee store refused the listing for a question nothing answered. */
export function needsShopeeAnswers(listing: AnsweredListing): boolean {
  return listing.stores.some(
    (store) =>
      store.marketplace === "shopee" &&
      store.status === "error" &&
      isShopeeAttributeRefusal(store.errorReason),
  );
}

function useAnswerShopee(listingId: string, onSaved: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (answers: ShopeeAttributeAnswer[]) =>
      answerShopeeAndRetryListing({ data: { listingId, answers } }),
    onSuccess: async ({ retried }) => {
      toast.success(
        retried > 0
          ? "Respostas salvas. Estamos publicando na Shopee de novo."
          : "Respostas salvas. Toque em Tentar de novo para publicar.",
      );
      await queryClient.invalidateQueries({ queryKey: ["listings"] });
      onSaved();
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
}

function AnswersFields({
  listingId,
  questions,
  onDone,
}: {
  listingId: string;
  questions: readonly ShopeeAttributeQuestion[];
  onDone: () => void;
}) {
  const [answers, setAnswers] = useState<ShopeeAnswerDraft[]>([]);
  const [triedToSend, setTriedToSend] = useState(false);
  const mutation = useAnswerShopee(listingId, onDone);
  useSuggestedShopeeAnswers(questions, answers, setAnswers);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mutation.isPending) {
      return;
    }
    const [first] = unansweredQuestions(questions, answers);
    if (first !== undefined) {
      setTriedToSend(true);
      document.getElementById(shopeeQuestionFieldId(ID_PREFIX, first.attributeId))?.focus();
      return;
    }
    mutation.mutate(answersToSend(questions, answers));
  }

  return (
    <form className="grid gap-5" onSubmit={handleSubmit} noValidate>
      {questions.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          A Shopee não pede mais nada para este anúncio. Toque em “Publicar de novo”.
        </p>
      ) : (
        <ShopeeQuestionList
          idPrefix={ID_PREFIX}
          questions={questions}
          answers={answers}
          showErrors={triedToSend}
          onChange={setAnswers}
        />
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancelar
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Publicando…" : "Publicar de novo"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function AnswersForm({ listingId, onDone }: { listingId: string; onDone: () => void }) {
  const query = useQuery(listingShopeeQuestionsQueryOptions(listingId));
  if (query.isError) {
    return (
      <ErrorState
        message={`Não deu para ver o que a Shopee pede. ${errorMessage(query.error)}`}
        onRetry={() => void query.refetch()}
      />
    );
  }
  if (query.data === undefined) {
    return (
      <div className="grid gap-2" aria-live="polite">
        <p className="text-sm text-muted-foreground">Vendo o que a Shopee pede…</p>
        <Skeleton className="h-11 w-full rounded-2xl" />
        <Skeleton className="h-11 w-full rounded-2xl" />
      </div>
    );
  }
  return <AnswersFields listingId={listingId} questions={query.data} onDone={onDone} />;
}

/** "Responder à Shopee": answers what Shopee asked and sends the publication again. */
export function ShopeeAnswersDialog({
  open,
  onOpenChange,
  listing,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  listing: AnsweredListing;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-5 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-lg">Responder à Shopee</DialogTitle>
          <DialogDescription>
            A Shopee só aceita o anúncio com estas respostas. Depois de responder, publicamos de
            novo.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <AnswersForm listingId={listing.listingId} onDone={() => onOpenChange(false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** The refused card's main action when Shopee asked something nothing answered. */
export function ShopeeAnswersButton({
  listing,
  className,
}: {
  listing: AnsweredListing;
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
        Responder à Shopee
      </Button>
      <ShopeeAnswersDialog open={open} onOpenChange={setOpen} listing={listing} />
    </>
  );
}
