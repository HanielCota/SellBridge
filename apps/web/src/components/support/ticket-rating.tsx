import { StarIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { MAX_RATING } from "@sellbridge/shared/ticket-rules";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { FormErrorAlert } from "@/components/form/form-feedback";
import { StarInput } from "@/components/form/star-input";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { rateMyTicket } from "@/features/support/support.functions";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

const STARS = Array.from({ length: MAX_RATING }, (_, index) => index + 1);

/** Read-only stars, for a rating already given. */
export function RatingStars({ rating, className }: { rating: number; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-0.5", className)}>
      <span className="sr-only">{`${rating} de ${MAX_RATING} estrelas`}</span>
      {STARS.map((star) => (
        <Icon
          icon={StarIcon}
          key={star}
          weight={star <= rating ? "solid" : "regular"}
          className={cn("size-4", star <= rating ? "text-amber-500" : "text-muted-foreground/40")}
          aria-hidden="true"
        />
      ))}
    </span>
  );
}

/** After the ticket closes, the reseller rates the help once (1 to 5, optional comment). */
export function TicketRatingForm({ ticketId }: { ticketId: string }) {
  const queryClient = useQueryClient();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const mutation = useMutation({
    mutationFn: () =>
      rateMyTicket({
        data: { ticketId, rating, ...(comment.trim() ? { comment } : {}) },
      }),
    onSuccess: async () => {
      toast.success("Obrigado pela avaliação");
      await queryClient.invalidateQueries({ queryKey: ["tickets"] });
    },
  });
  return (
    <section
      aria-labelledby="rating-title"
      className="surface-card space-y-4 rounded-3xl bg-card p-5"
    >
      <div className="space-y-1">
        <h2 id="rating-title" className="section-title">
          Como foi o atendimento?
        </h2>
        <p className="text-sm text-muted-foreground">Sua nota ajuda a equipe a melhorar.</p>
      </div>
      <StarInput legend="Nota do atendimento" value={rating} onChange={setRating} />
      {rating > 0 ? (
        <Textarea
          aria-label="Comentário (opcional)"
          placeholder="Quer contar mais alguma coisa? (opcional)"
          rows={2}
          maxLength={1000}
          value={comment}
          onChange={(event) => setComment(event.target.value)}
        />
      ) : null}
      <FormErrorAlert message={mutation.isError ? errorMessage(mutation.error) : null} />
      <Button
        variant="secondary"
        disabled={rating === 0 || mutation.isPending}
        aria-busy={mutation.isPending}
        onClick={() => mutation.mutate()}
      >
        {mutation.isPending ? "Enviando…" : "Enviar avaliação"}
      </Button>
    </section>
  );
}
