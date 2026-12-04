import {
  LISTING_AI_AUTOMATIC_ATTEMPT,
  LISTING_AI_MAX_ATTEMPTS,
  type ListingAiDraftFailure,
  type ListingAiDraftKind,
} from "@sellbridge/database/repositories";

export interface ListingAiDraftRow {
  id: string;
  kind: ListingAiDraftKind;
  photoPosition: number;
  attempt: number;
  status: "pending" | "ready" | "failed";
  failureReason: ListingAiDraftFailure | null;
  description: string | null;
}

export interface ListingAiVersion {
  draftId: string;
  /** 0 for the automatic run the screen starts by itself. */
  attempt: number;
  /** Only on description versions. */
  description: string | null;
}

/** One supplier photo (or the description) and what the AI made of it so far. */
export interface ListingAiSlot {
  position: number;
  versions: ListingAiVersion[];
  running: boolean;
  attemptsLeft: number;
  /** Why the latest attempt failed, while no newer attempt replaced it. */
  failure: ListingAiDraftFailure | null;
}

function slotFrom(position: number, rows: readonly ListingAiDraftRow[]): ListingAiSlot {
  const counted = rows.filter(({ status }) => status !== "failed");
  const latest = rows.at(-1);
  return {
    position,
    versions: rows
      .filter(({ status }) => status === "ready")
      .map(({ id, attempt, description }) => ({ draftId: id, attempt, description })),
    running: counted.some(({ status }) => status === "pending"),
    attemptsLeft: Math.max(
      0,
      LISTING_AI_MAX_ATTEMPTS -
        counted.filter(({ attempt }) => attempt !== LISTING_AI_AUTOMATIC_ATTEMPT).length,
    ),
    failure: latest?.status === "failed" ? latest.failureReason : null,
  };
}

/**
 * Groups a reseller's attempts on one product by photo, oldest first; positions the AI never
 * touched are left out.
 */
export function summarizeListingAiDrafts(rows: readonly ListingAiDraftRow[]) {
  const description = rows.filter(({ kind }) => kind === "description");
  const photos = new Map<number, ListingAiDraftRow[]>();

  for (const row of rows) {
    if (row.kind === "photo") {
      const positionRows = photos.get(row.photoPosition) ?? [];
      positionRows.push(row);
      photos.set(row.photoPosition, positionRows);
    }
  }

  return {
    description: slotFrom(0, description),
    photos: Array.from(photos, ([position, photoRows]) => slotFrom(position, photoRows)).toSorted(
      (first, second) => first.position - second.position,
    ),
  };
}

export type ListingAiSummary = ReturnType<typeof summarizeListingAiDrafts>;

/**
 * The finished automatic photos to pick for the reseller: only on photos she has not picked or
 * changed herself on this screen, so going back to the original sticks.
 */
export function automaticPhotosToChoose(
  slots: readonly ListingAiSlot[],
  handledPositions: ReadonlySet<number>,
): { position: number; draftId: string }[] {
  return slots.flatMap(({ position, versions }) => {
    const automatic = versions.find(({ attempt }) => attempt === LISTING_AI_AUTOMATIC_ATTEMPT);

    if (automatic === undefined || handledPositions.has(position)) {
      return [];
    }

    return [{ position, draftId: automatic.draftId }];
  });
}
