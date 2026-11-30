import {
  redactContactDetails,
  toPaginated,
  type Paginated,
  type Pagination,
} from "@sellbridge/shared/schemas";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../client.ts";
import { sqlIntegerSchema } from "./sql/raw-values.ts";
import { containsPattern } from "./sql/search-pattern.ts";

/**
 * One review as moderation reads it: the comment, with the supplier, the order and the store
 * behind it. Comments are never shown to other resellers nor to the supplier: a reseller may
 * blame the supplier for the marketplace's logistics, so only moderation reads them.
 */
export interface ModeratedSupplierReview {
  id: string;
  supplierId: string;
  supplierName: string;
  rating: number;
  tags: string[];
  comment: string;
  externalOrderId: string;
  storeName: string;
  createdAt: Date;
}

export interface ModerationFilters {
  /** One supplier's reviews (its admin page); every supplier's when left out. */
  supplierId?: string | undefined;
  /** Leaves out reviews without a comment, blank or spaces only. */
  withCommentOnly: boolean;
  /** Reviews written from this instant (inclusive)… */
  from?: Date | undefined;
  /** …up to this one (exclusive). */
  to?: Date | undefined;
  /** Stars from and up to, both inclusive (1 to 5). */
  ratingMin?: number | undefined;
  ratingMax?: number | undefined;
  /** Only reviews marked with this aspect tag, such as `packaging:bad`. */
  tag?: string | undefined;
  /** Part of the supplier's name, any case. */
  supplierQuery?: string | undefined;
}

const moderatedReviewRowSchema = z.object({
  id: z.string(),
  supplier_id: z.string(),
  supplier_name: z.string(),
  rating: sqlIntegerSchema,
  tags: z.array(z.string()),
  comment: z.string(),
  external_order_id: z.string(),
  shop_name: z.string(),
  created_at: z.coerce.date(),
});

function toModeratedReview(row: z.infer<typeof moderatedReviewRowSchema>): ModeratedSupplierReview {
  return {
    id: row.id,
    supplierId: row.supplier_id,
    supplierName: row.supplier_name,
    rating: row.rating,
    tags: row.tags,
    // Reviews saved before comments were cleaned on save may still carry contact details.
    comment: redactContactDetails(row.comment),
    externalOrderId: row.external_order_id,
    storeName: row.shop_name,
    createdAt: row.created_at,
  };
}

/** The screen's filters: period, stars, aspect and supplier name. */
function narrowingConditions(filters: ModerationFilters): SQL[] {
  const conditions: SQL[] = [];
  if (filters.from !== undefined) {
    conditions.push(sql`r.created_at >= ${filters.from.toISOString()}::timestamptz`);
  }
  if (filters.to !== undefined) {
    conditions.push(sql`r.created_at < ${filters.to.toISOString()}::timestamptz`);
  }
  if (filters.ratingMin !== undefined) {
    conditions.push(sql`r.rating >= ${filters.ratingMin}`);
  }
  if (filters.ratingMax !== undefined) {
    conditions.push(sql`r.rating <= ${filters.ratingMax}`);
  }
  if (filters.tag !== undefined) {
    conditions.push(sql`${filters.tag} = any(r.tags)`);
  }
  if (filters.supplierQuery !== undefined && filters.supplierQuery.trim() !== "") {
    conditions.push(sql`s.name ilike ${containsPattern(filters.supplierQuery)}`);
  }
  return conditions;
}

function moderationConditions(filters: ModerationFilters): SQL {
  const conditions: SQL[] = [sql`true`];
  if (filters.supplierId !== undefined) {
    conditions.push(sql`r.supplier_id = ${filters.supplierId}::uuid`);
  }
  if (filters.withCommentOnly) {
    // Any non-space character: `btrim` alone keeps a comment of line breaks or tabs, which the
    // screen shows as "Sem comentário."
    conditions.push(sql`r.comment ~ '[^[:space:]]'`);
  }
  return sql.join([...conditions, ...narrowingConditions(filters)], sql` and `);
}

/**
 * Reviews for the SellBridge team only (`reviews.moderate`), newest first: one supplier's or
 * every supplier's, optionally only the ones with a comment.
 */
export async function listReviewsForModeration(
  database: Database,
  filters: ModerationFilters,
  pagination: Pagination,
): Promise<Paginated<ModeratedSupplierReview>> {
  const where = moderationConditions(filters);
  const [rows, totals] = await Promise.all([
    database.execute(sql`
      select r.id, r.supplier_id, s.name as supplier_name, r.rating, r.tags, r.comment,
        o.external_order_id, sc.shop_name, r.created_at
      from supplier_reviews r
      join suppliers s on s.id = r.supplier_id
      join orders o on o.id = r.order_id
      join store_connections sc on sc.id = o.store_connection_id
      where ${where}
      order by r.created_at desc, r.id
      limit ${pagination.pageSize} offset ${(pagination.page - 1) * pagination.pageSize}
    `),
    database.execute(sql`
      select count(*) as total
      from supplier_reviews r
      join suppliers s on s.id = r.supplier_id
      where ${where}
    `),
  ]);
  const total = z.object({ total: sqlIntegerSchema }).parse(totals[0]).total;
  const items = z
    .array(moderatedReviewRowSchema)
    .parse([...rows])
    .map(toModeratedReview);
  return toPaginated(items, total, pagination);
}

/** The moderation page's summary for a period and the one before it of the same length. */
export interface ModerationSummary {
  /** Average stars; null without reviews. */
  average: number | null;
  previousAverage: number | null;
  total: number;
  /** Reviews with three stars or fewer. */
  low: number;
  previousLow: number;
  /** The complaint tag marked most often in the period, with how many times. */
  topComplaint: { tag: string; count: number } | null;
}

const summaryRowSchema = z.object({
  average: z.coerce.number().nullable(),
  previous_average: z.coerce.number().nullable(),
  total: sqlIntegerSchema,
  low: sqlIntegerSchema,
  previous_low: sqlIntegerSchema,
});

const complaintRowSchema = z.object({ tag: z.string(), total: sqlIntegerSchema });

/** Low ratings are three stars or fewer, as the reseller's form offers complaint tags from three. */
const LOW_RATING_MAX = 3;

/**
 * Average, low ratings and the most marked complaint of every supplier's reviews in a period,
 * beside the previous period, for the team's moderation page.
 */
export async function summarizeReviewsForModeration(
  database: Database,
  range: { from: Date; to: Date; previousFrom: Date; previousTo: Date },
): Promise<ModerationSummary> {
  const from = range.from.toISOString();
  const to = range.to.toISOString();
  const previousFrom = range.previousFrom.toISOString();
  const previousTo = range.previousTo.toISOString();
  const current = sql`r.created_at >= ${from}::timestamptz and r.created_at < ${to}::timestamptz`;
  const previous = sql`r.created_at >= ${previousFrom}::timestamptz and r.created_at < ${previousTo}::timestamptz`;
  const [totals, complaints] = await Promise.all([
    database.execute(sql`
      select
        avg(r.rating) filter (where ${current}) as average,
        avg(r.rating) filter (where ${previous}) as previous_average,
        count(*) filter (where ${current}) as total,
        count(*) filter (where ${current} and r.rating <= ${LOW_RATING_MAX}) as low,
        count(*) filter (where ${previous} and r.rating <= ${LOW_RATING_MAX}) as previous_low
      from supplier_reviews r
      where (${current}) or (${previous})
    `),
    database.execute(sql`
      select tag, count(*) as total
      from supplier_reviews r, unnest(r.tags) as tag
      where ${current} and tag like '%:bad'
      group by tag
      order by total desc, tag
      limit 1
    `),
  ]);
  const row = summaryRowSchema.parse(totals[0]);
  const complaint = complaints[0] === undefined ? null : complaintRowSchema.parse(complaints[0]);
  return {
    average: row.average,
    previousAverage: row.previous_average,
    total: row.total,
    low: row.low,
    previousLow: row.previous_low,
    topComplaint: complaint === null ? null : { tag: complaint.tag, count: complaint.total },
  };
}
