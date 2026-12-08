import { useQuery } from "@tanstack/react-query";
import { Icon } from "@/components/icons/icon";
import { RefreshCircleIcon, StarsIcon } from "@/components/icons/solar";
import { Button } from "@/components/ui/button";
import type { ListingAiSlot, ListingAiSummary } from "@/features/listing-ai/draft-summary";
import { getListingAiDrafts } from "@/features/listing-ai/listing-ai.functions";
import { cn } from "@/lib/utils";

const POLL_WHILE_RUNNING_MS = 3_000;

const FAILURES: Record<NonNullable<ListingAiSlot["failure"]>, string> = {
  source_unavailable:
    "Não conseguimos baixar a foto do fornecedor. Sua tentativa não foi gasta. Use a foto original.",
  generation_failed:
    "A IA não conseguiu refazer desta vez. Sua tentativa não foi gasta, pode tentar de novo.",
  unsupported_claims:
    "A IA mudou informações do produto, então o texto foi descartado. Sua tentativa não foi gasta, pode tentar de novo.",
  not_configured: "A IA está desligada no momento. Publique com as fotos e o texto do fornecedor.",
  out_of_credit:
    "A IA não está funcionando agora. A equipe já foi avisada. Sua tentativa não foi gasta, tente de novo mais tarde.",
  rate_limited:
    "A IA está muito ocupada agora. Sua tentativa não foi gasta, tente de novo em alguns minutos.",
};

export function listingAiQueryKey(productId: string) {
  return ["listing-ai", productId] as const;
}

export function emptySlot(position: number): ListingAiSlot {
  return { position, versions: [], running: false, attemptsLeft: 3, failure: null };
}

function attemptsText(slot: ListingAiSlot): string {
  if (slot.attemptsLeft === 0) {
    return "Você já usou as 3 tentativas";
  }

  return slot.attemptsLeft === 1 ? "Resta 1 tentativa" : `Restam ${slot.attemptsLeft} tentativas`;
}

export function isRunning(summary: ListingAiSummary | undefined): boolean {
  if (summary === undefined) {
    return false;
  }

  return summary.description.running || summary.photos.some(({ running }) => running);
}

/** The reseller's AI attempts on one product, polled while one is running. */
export function useListingAiSummary(productId: string) {
  return useQuery({
    queryKey: listingAiQueryKey(productId),
    queryFn: () => getListingAiDrafts({ data: { productId } }),
    refetchInterval: (current) => (isRunning(current.state.data) ? POLL_WHILE_RUNNING_MS : false),
  });
}

export function CreateButton({
  slot,
  pending,
  idleLabel,
  againLabel,
  className,
  onCreate,
}: {
  slot: ListingAiSlot;
  pending: boolean;
  idleLabel: string;
  againLabel: string;
  className?: string;
  onCreate: () => void;
}) {
  const busy = pending || slot.running;
  const label = slot.versions.length === 0 ? idleLabel : againLabel;

  return (
    <Button
      type="button"
      variant="outline"
      className={cn("h-auto min-h-11 w-full whitespace-normal sm:w-auto", className)}
      disabled={busy || slot.attemptsLeft === 0}
      onClick={onCreate}
    >
      <Icon
        icon={busy ? RefreshCircleIcon : StarsIcon}
        className={cn(busy && "animate-spin")}
        aria-hidden="true"
      />
      {busy ? "A IA está trabalhando… leva até 1 minuto" : label}
    </Button>
  );
}

export function SlotStatus({ slot }: { slot: ListingAiSlot }) {
  return (
    <div className="space-y-1 text-sm" aria-live="polite">
      {slot.failure === null ? null : <p className="text-destructive">{FAILURES[slot.failure]}</p>}
      <p className="text-muted-foreground">{attemptsText(slot)}</p>
    </div>
  );
}
