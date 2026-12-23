import { useQuery } from "@tanstack/react-query";
import type { ListingAiSlot, ListingAiSummary } from "@/features/listing-ai/draft-summary";
import { getListingAiDrafts } from "@/features/listing-ai/listing-ai.functions";

const POLL_WHILE_RUNNING_MS = 3_000;

/** Why the AI has no draft to show, in the reseller's words. */
export const AI_FAILURE_TEXTS: Record<NonNullable<ListingAiSlot["failure"]>, string> = {
  source_unavailable:
    "Não conseguimos baixar a foto do fornecedor. Sua tentativa não foi gasta, pode tentar de novo.",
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

export function isRunning(summary: ListingAiSummary | undefined): boolean {
  if (summary === undefined) {
    return false;
  }

  return (
    summary.description.running ||
    summary.title.running ||
    summary.photos.some(({ running }) => running)
  );
}

/** The reseller's AI attempts on one product, polled while one is running. */
export function useListingAiSummary(productId: string) {
  return useQuery({
    queryKey: listingAiQueryKey(productId),
    queryFn: () => getListingAiDrafts({ data: { productId } }),
    refetchInterval: (current) => (isRunning(current.state.data) ? POLL_WHILE_RUNNING_MS : false),
  });
}
