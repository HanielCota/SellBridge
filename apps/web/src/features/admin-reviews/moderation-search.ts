import {
  REVIEW_TAGS,
  isoDateSchema,
  optionalParameter,
  pageNumberSchema,
  periodPresetSchema,
  reviewTagSchema,
  withFallback,
} from "@sellbridge/shared/schemas";
import { z } from "zod";

/** Short pages: each review is a few lines of text to read, not a row to scan. */
export const MODERATED_REVIEWS_PAGE_SIZE = 10;

/** The stars filter: low (1–3), good (4–5) or one exact number of stars. */
export const RATING_FILTERS = ["todas", "baixas", "boas", "1", "2", "3", "4", "5"] as const;
export type RatingFilter = (typeof RATING_FILTERS)[number];

export const RATING_FILTER_LABELS: Record<RatingFilter, string> = {
  todas: "Todas",
  baixas: "Baixas (1 a 3)",
  boas: "Boas (4 e 5)",
  "1": "1 estrela",
  "2": "2 estrelas",
  "3": "3 estrelas",
  "4": "4 estrelas",
  "5": "5 estrelas",
};

const ANY_TAG = "todos";
export const TAG_FILTERS = [ANY_TAG, ...REVIEW_TAGS] as const;
export type TagFilter = (typeof TAG_FILTERS)[number];

const SUPPLIER_QUERY_MAX_LENGTH = 100;

/**
 * `/admin/avaliacoes` address: page, period, stars, aspect, supplier name and "Só com
 * comentário", on by default since the comments are what moderation is there to read. A
 * hand-edited value falls back to the default.
 */
export const moderationSearchSchema = z.object({
  page: withFallback(pageNumberSchema.default(1), 1),
  withComment: withFallback(z.boolean().default(true), true),
  period: withFallback(periodPresetSchema.default("30d"), "30d"),
  from: optionalParameter(isoDateSchema),
  to: optionalParameter(isoDateSchema),
  nota: withFallback(z.enum(RATING_FILTERS).default("todas"), "todas"),
  criterio: withFallback(z.enum(TAG_FILTERS).default(ANY_TAG), ANY_TAG),
  fornecedor: optionalParameter(z.string().trim().max(SUPPLIER_QUERY_MAX_LENGTH)),
});

export type ModerationSearch = z.infer<typeof moderationSearchSchema>;

/** Input of the moderation server function: one supplier (its admin page) or all of them. */
export const moderatedReviewsInputSchema = z.object({
  supplierId: z.uuid().optional(),
  withCommentOnly: z.boolean(),
  page: pageNumberSchema.default(1),
  period: periodPresetSchema.optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  rating: z.enum(RATING_FILTERS).default("todas"),
  tag: reviewTagSchema.optional(),
  supplierQuery: z.string().trim().max(SUPPLIER_QUERY_MAX_LENGTH).optional(),
});

export type ModeratedReviewsInput = z.input<typeof moderatedReviewsInputSchema>;

/** The stars filter as the inclusive range the database reads. */
export function ratingRange(filter: RatingFilter): { ratingMin?: number; ratingMax?: number } {
  if (filter === "todas") {
    return {};
  }
  if (filter === "baixas") {
    return { ratingMax: 3 };
  }
  if (filter === "boas") {
    return { ratingMin: 4 };
  }
  const stars = Number(filter);
  return { ratingMin: stars, ratingMax: stars };
}

/** The page's address as the server function's input. */
export function moderationInput(search: ModerationSearch): ModeratedReviewsInput {
  return {
    withCommentOnly: search.withComment,
    page: search.page,
    period: search.period,
    from: search.from,
    to: search.to,
    rating: search.nota,
    tag: search.criterio === ANY_TAG ? undefined : search.criterio,
    supplierQuery:
      search.fornecedor === undefined || search.fornecedor === "" ? undefined : search.fornecedor,
  };
}

export type SummaryCardKey = "all" | "low" | "complaint";

/**
 * The summary card that matches the filters in use, lit like the report's lead card; none when
 * the filters are something no card applies (a single star count, another complaint).
 */
export function activeSummaryCard(
  filters: { nota: string; criterio: string },
  topComplaint: string | null,
): SummaryCardKey | null {
  if (filters.criterio !== "todos") {
    return filters.criterio === topComplaint && filters.nota === "todas" ? "complaint" : null;
  }
  if (filters.nota === "baixas") {
    return "low";
  }
  return filters.nota === "todas" ? "all" : null;
}
