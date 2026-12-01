import {
  listReviewsForModeration,
  summarizeReviewsForModeration,
} from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import { resolvePeriod } from "@sellbridge/shared/period-range";
import { keepPreviousData, queryOptions } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";
import { database } from "@/lib/server/database";
import { staffMiddleware } from "@/lib/server/middleware";
import {
  MODERATED_REVIEWS_PAGE_SIZE,
  moderatedReviewsInputSchema,
  ratingRange,
  type ModeratedReviewsInput,
} from "./moderation-search";

/** The period of the input as dates, or no limit when the caller asked for none (a supplier's page). */
function periodOf(input: {
  period?: ModeratedReviewsInput["period"] | undefined;
  from?: string | undefined;
  to?: string | undefined;
}) {
  if (input.period === undefined) {
    return null;
  }
  return resolvePeriod({ period: input.period, from: input.from, to: input.to }, new Date());
}

/**
 * Reviews with their comment, supplier, order and store, newest first, plus the period's summary
 * when a period is asked. Comments are read only by moderation: the permission is checked here,
 * on the server, so an agent or a reseller calling the function directly is refused (403) like
 * one opening the screen.
 */
export const adminListReviews = createServerFn({ method: "GET" })
  .middleware([staffMiddleware("reviews.moderate")])
  .validator(moderatedReviewsInputSchema)
  .handler(async ({ context, data }) => {
    logger.info("supplier_reviews.moderation_read", {
      userId: context.userId,
      supplierId: data.supplierId ?? "all",
      withCommentOnly: data.withCommentOnly,
      page: data.page,
      period: data.period ?? "all",
      rating: data.rating,
    });
    const period = periodOf(data);
    const [reviews, summary] = await Promise.all([
      listReviewsForModeration(
        database,
        {
          supplierId: data.supplierId,
          withCommentOnly: data.withCommentOnly,
          from: period?.from,
          to: period?.to,
          ...ratingRange(data.rating),
          tag: data.tag,
          supplierQuery: data.supplierQuery,
        },
        { page: data.page, pageSize: MODERATED_REVIEWS_PAGE_SIZE },
      ),
      period === null
        ? Promise.resolve(null)
        : summarizeReviewsForModeration(database, {
            from: period.from,
            to: period.to,
            previousFrom: period.previousFrom,
            previousTo: period.previousTo,
          }),
    ]);
    return {
      ...reviews,
      summary,
      period: period === null ? null : { fromDate: period.fromDate, toDate: period.toDate },
    };
  });

export const moderatedReviewsQueryOptions = (input: ModeratedReviewsInput) =>
  queryOptions({
    queryKey: ["admin-reviews", input],
    queryFn: () => adminListReviews({ data: input }),
    placeholderData: keepPreviousData,
  });
