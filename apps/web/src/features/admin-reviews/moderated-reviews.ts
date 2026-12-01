import { REVIEW_TAG_LABELS, reviewTagSchema } from "@sellbridge/shared/schemas";

export interface ReviewReason {
  label: string;
  /** Praise (`:good`) or complaint (`:bad`), for the color of its pill. */
  praise: boolean;
}

/** The review tags as pills: label and whether it praises; unknown tags are skipped. */
export function reviewReasons(tags: readonly string[]): ReviewReason[] {
  return tags.flatMap((tag) => {
    const parsed = reviewTagSchema.safeParse(tag);
    return parsed.success
      ? [{ label: REVIEW_TAG_LABELS[parsed.data], praise: parsed.data.endsWith(":good") }]
      : [];
  });
}

/** A comment left blank, or only spaces, reads as no comment. */
export function hasComment(comment: string): boolean {
  return comment.trim() !== "";
}

/**
 * The supplier has no review at all. A page past the end (reviews removed while paging) is
 * not "no reviews": it keeps the pager, so the reader can step back.
 */
export function hasNoReviews(list: { total: number }): boolean {
  return list.total === 0;
}
