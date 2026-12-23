import { LISTING_AI_AUTOMATIC_ATTEMPT } from "@sellbridge/shared/listing-ai";
import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { listingTitleWordKey } from "@sellbridge/shared/listing-ai-title";
import type { Database, DatabaseExecutor } from "../client.ts";
import {
  listingAiDrafts as drafts,
  listingFamilies,
  listingTargets,
  listings,
  organization,
  supplierProducts,
} from "../schema/index.ts";

/** Attempts per photo (and for the description); a failed attempt does not count. */
export const LISTING_AI_MAX_ATTEMPTS = 3;
/**
 * A generation still pending after this long died with its worker; it frees its attempt. A cover
 * may take 9 minutes (three photos of up to 2 minutes and their checks of up to 1) plus its wait
 * in the queue: freeing one that still runs would pay for it twice.
 */
const STALE_PENDING_IN_MS = 15 * 60 * 1000;

type Draft = typeof drafts.$inferInsert;
export type ListingAiDraftKind = NonNullable<Draft["kind"]>;
export type ListingAiDraftFailure = NonNullable<Draft["failureReason"]>;
export type ListingAiDraftKey = Pick<
  Draft,
  "tenantId" | "supplierProductId" | "kind" | "photoPosition" | "familyId"
>;
export type ListingAiDraftResult = Pick<
  Draft,
  | "description"
  | "title"
  | "image"
  | "imageMimeType"
  | "coverFingerprint"
  | "inputTokens"
  | "textOutputTokens"
  | "imageOutputTokens"
  | "costUsdNanos"
>;
export type ListingAiDraftUsage = Pick<
  Draft,
  "inputTokens" | "textOutputTokens" | "imageOutputTokens" | "costUsdNanos"
>;

export type ListingAiDraftReservation =
  | { outcome: "reserved"; id: string; attempt: number }
  | { outcome: "limit_reached" }
  | { outcome: "already_running" };

export type ListingAiAutomaticReservation =
  { outcome: "reserved"; id: string } | { outcome: "already_started" };

function draftScope(tenantId: string, productId: string, familyId: string | null | undefined) {
  const owner = eq(drafts.tenantId, tenantId);
  return familyId == null
    ? and(
        owner,
        eq(drafts.supplierProductId, productId),
        isNull(drafts.familyId),
        or(ne(drafts.kind, "title"), ne(drafts.photoPosition, 1)),
      )
    : and(owner, eq(drafts.familyId, familyId));
}

function sameKey(key: ListingAiDraftKey) {
  return and(
    draftScope(key.tenantId, key.supplierProductId, key.familyId),
    eq(drafts.kind, key.kind),
    eq(drafts.photoPosition, key.photoPosition),
  );
}

async function expireStalePending(
  database: Database,
  tenantId: string,
  productId: string,
  familyId?: string | null,
) {
  await database
    .update(drafts)
    .set({ status: "failed", failureReason: "generation_failed" })
    .where(
      and(
        draftScope(tenantId, productId, familyId),
        eq(drafts.status, "pending"),
        lt(drafts.createdAt, new Date(Date.now() - STALE_PENDING_IN_MS)),
      ),
    );
}

/**
 * Takes the next attempt for one photo (or the description) before any paid request. A failed
 * attempt frees its number, so the count only covers pending and ready rows; the partial unique
 * index turns a double click into `already_running`.
 */
export async function reserveListingAiDraft(
  database: Database,
  request: ListingAiDraftKey & Pick<Draft, "model" | "sourceImageUrl">,
): Promise<ListingAiDraftReservation> {
  await expireStalePending(database, request.tenantId, request.supplierProductId, request.familyId);
  const taken = await database
    .select({ status: drafts.status, attempt: drafts.attempt })
    .from(drafts)
    .where(and(sameKey(request), ne(drafts.status, "failed")));

  if (taken.some(({ status }) => status === "pending")) {
    return { outcome: "already_running" };
  }

  const counted = taken.filter(({ attempt }) => attempt !== LISTING_AI_AUTOMATIC_ATTEMPT);

  if (counted.length >= LISTING_AI_MAX_ATTEMPTS) {
    return { outcome: "limit_reached" };
  }

  const attempt = counted.length + 1;
  const [reserved] = await database
    .insert(drafts)
    .values({ ...request, attempt })
    .onConflictDoNothing()
    .returning({ id: drafts.id });

  if (reserved === undefined) {
    return { outcome: "already_running" };
  }

  return { outcome: "reserved", id: reserved.id, attempt };
}

/**
 * Takes the automatic run for one photo, once ever per reseller and photo: any earlier row, even
 * a failed one or one the reseller asked for, means the screen already had its chance, so opening
 * it again never pays twice.
 */
export async function reserveAutomaticListingAiDraft(
  database: Database,
  request: ListingAiDraftKey & Pick<Draft, "model" | "sourceImageUrl">,
): Promise<ListingAiAutomaticReservation> {
  const [earlier] = await database
    .select({ id: drafts.id })
    .from(drafts)
    .where(sameKey(request))
    .limit(1);

  if (earlier !== undefined) {
    return { outcome: "already_started" };
  }

  const [reserved] = await database
    .insert(drafts)
    .values({ ...request, attempt: LISTING_AI_AUTOMATIC_ATTEMPT })
    .onConflictDoNothing()
    .returning({ id: drafts.id });

  if (reserved === undefined) {
    return { outcome: "already_started" };
  }

  return { outcome: "reserved", id: reserved.id };
}

/**
 * Takes one more automatic run for a photo a waiting publication still needs. Unlike the screen's
 * run it may follow failed ones; the partial unique index turns a run already pending or ready
 * into `already_started`, so two publications of the product never pay twice.
 */
export async function reserveAutomaticListingAiRetry(
  database: Database,
  request: ListingAiDraftKey & Pick<Draft, "model" | "sourceImageUrl">,
): Promise<ListingAiAutomaticReservation> {
  await expireStalePending(database, request.tenantId, request.supplierProductId, request.familyId);
  const [reserved] = await database
    .insert(drafts)
    .values({ ...request, attempt: LISTING_AI_AUTOMATIC_ATTEMPT })
    .onConflictDoNothing()
    .returning({ id: drafts.id });

  if (reserved === undefined) {
    return { outcome: "already_started" };
  }

  return { outcome: "reserved", id: reserved.id };
}

/**
 * Whether the AI photos are stopped by a lack of credit (the newest photo run failed for it), and
 * how many publications wait for their cover meanwhile, for the team's notice in Problemas.
 *
 * @param coverReasons - The reasons a publication waiting for its AI cover carries: still retrying
 * by itself, or stopped until the reseller asks again.
 */
export async function findListingsHeldWithoutAiCredit(
  database: Database,
  coverReasons: readonly string[],
): Promise<{ creditRanOut: boolean; held: number }> {
  const [newest] = await database
    .select({ status: drafts.status, failureReason: drafts.failureReason })
    .from(drafts)
    .where(eq(drafts.kind, "photo"))
    .orderBy(desc(drafts.createdAt))
    .limit(1);
  const creditRanOut = newest?.status === "failed" && newest.failureReason === "out_of_credit";

  if (creditRanOut) {
    const [waiting] = await database
      .select({ held: sql<number>`count(*)`.mapWith(Number) })
      .from(listingTargets)
      .where(
        and(
          inArray(listingTargets.status, ["pending", "error"]),
          inArray(listingTargets.errorReason, [...coverReasons]),
        ),
      );
    return { creditRanOut, held: waiting?.held ?? 0 };
  }

  return { creditRanOut, held: 0 };
}

/**
 * Puts a gallery with the AI cover on a listing whose cover is still the supplier's; a cover the
 * reseller chose is never replaced.
 */
export async function putAiGalleryOnListing(
  database: Database,
  scope: { tenantId: string; listingId: string; supplierCover: string },
  imageUrls: readonly string[],
): Promise<void> {
  await database
    .update(listings)
    .set({ imageUrls: [...imageUrls] })
    .where(
      and(
        eq(listings.id, scope.listingId),
        eq(listings.tenantId, scope.tenantId),
        or(isNull(listings.imageUrls), sql`${listings.imageUrls}[1] = ${scope.supplierCover}`),
      ),
    );
}

/** What the worker needs to run one reserved attempt. */
export async function findListingAiDraftJob(database: Database, id: string) {
  const [row] = await database
    .select({
      id: drafts.id,
      tenantId: drafts.tenantId,
      supplierProductId: drafts.supplierProductId,
      familyId: drafts.familyId,
      kind: drafts.kind,
      photoPosition: drafts.photoPosition,
      attempt: drafts.attempt,
      status: drafts.status,
      sourceImageUrl: drafts.sourceImageUrl,
      productDescription: supplierProducts.description,
      productTitle: supplierProducts.title,
      productAttributes: supplierProducts.mercadoLivreAttributes,
    })
    .from(drafts)
    .innerJoin(supplierProducts, eq(supplierProducts.id, drafts.supplierProductId))
    .where(eq(drafts.id, id));
  return row;
}

async function saveReadyDraft(
  database: DatabaseExecutor,
  id: string,
  result: ListingAiDraftResult,
): Promise<"ready" | "gone"> {
  const [updated] = await database
    .update(drafts)
    .set({ ...result, status: "ready" })
    .where(and(eq(drafts.id, id), eq(drafts.status, "pending")))
    .returning({ id: drafts.id });
  return updated === undefined ? "gone" : "ready";
}

/** Recheck the generated words against the newest listings and ready drafts under one lock. */
export async function completeListingAiDraft(
  database: Database,
  id: string,
  result: ListingAiDraftResult,
): Promise<"ready" | "failed" | "gone"> {
  const { title, ...usage } = result;
  if (title == null) {
    return saveReadyDraft(database, id, result);
  }
  return database.transaction(async (transaction) => {
    const [scope] = await transaction
      .select({ tenantId: drafts.tenantId, supplierProductId: drafts.supplierProductId })
      .from(drafts)
      .where(and(eq(drafts.id, id), eq(drafts.kind, "title"), eq(drafts.status, "pending")));
    if (scope === undefined) {
      return "gone";
    }

    const wordKey = listingTitleWordKey(title);
    const lockKey = JSON.stringify(["listing-ai-title", scope.supplierProductId, wordKey]);
    await transaction.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);
    if (await hasMatchingListingTitle(transaction, scope, wordKey)) {
      const [updated] = await transaction
        .update(drafts)
        .set({ ...usage, status: "failed", failureReason: "unsupported_claims" })
        .where(and(eq(drafts.id, id), eq(drafts.status, "pending")))
        .returning({ id: drafts.id });
      return updated === undefined ? "gone" : "failed";
    }
    return saveReadyDraft(transaction, id, result);
  });
}

/** Frees the attempt; the usage is still kept, since a refused text was paid for. */
export async function failListingAiDraft(
  database: Database,
  id: string,
  failure: { reason: ListingAiDraftFailure; usage?: ListingAiDraftUsage | null },
): Promise<void> {
  await database
    .update(drafts)
    .set({ ...failure.usage, status: "failed", failureReason: failure.reason })
    .where(and(eq(drafts.id, id), eq(drafts.status, "pending")));
}

/** Every attempt of a reseller on one product, oldest first, without the image bytes. */
export async function listListingAiDrafts(
  database: Database,
  tenantId: string,
  productId: string,
  familyId?: string | null,
) {
  await expireStalePending(database, tenantId, productId, familyId);
  return database
    .select({
      id: drafts.id,
      kind: drafts.kind,
      photoPosition: drafts.photoPosition,
      attempt: drafts.attempt,
      status: drafts.status,
      failureReason: drafts.failureReason,
      description: drafts.description,
      title: drafts.title,
      costUsdNanos: drafts.costUsdNanos,
      createdAt: drafts.createdAt,
    })
    .from(drafts)
    .where(draftScope(tenantId, productId, familyId))
    .orderBy(drafts.createdAt, drafts.id);
}

/** The reseller's ready AI photos among `ids`, to build the gallery she chose. */
export function findReadyListingAiPhotos(
  database: Database,
  scope: { tenantId: string; productId: string; ids: readonly string[] },
) {
  if (scope.ids.length === 0) {
    return Promise.resolve([]);
  }

  return database
    .select({ id: drafts.id, photoPosition: drafts.photoPosition })
    .from(drafts)
    .where(
      and(
        eq(drafts.tenantId, scope.tenantId),
        eq(drafts.supplierProductId, scope.productId),
        eq(drafts.kind, "photo"),
        eq(drafts.status, "ready"),
        inArray(drafts.id, [...scope.ids]),
      ),
    );
}

/** At most this many earlier tries are compared: the automatic one plus the three paid. */
const MAX_EARLIER_PHOTOS = 4;

/** The ready AI photos a reseller already got for one photo, except `exceptId`, newest first. */
export function listEarlierListingAiPhotos(
  database: Database,
  scope: { tenantId: string; productId: string; photoPosition: number; exceptId: string },
) {
  return database
    .select({ image: drafts.image })
    .from(drafts)
    .where(
      and(
        eq(drafts.tenantId, scope.tenantId),
        eq(drafts.supplierProductId, scope.productId),
        eq(drafts.kind, "photo"),
        eq(drafts.photoPosition, scope.photoPosition),
        eq(drafts.status, "ready"),
        ne(drafts.id, scope.exceptId),
      ),
    )
    .orderBy(desc(drafts.createdAt))
    .limit(MAX_EARLIER_PHOTOS);
}

/** Enough to keep a very popular product apart without loading its whole history. */
const MAX_COMPARED_COVERS = 5_000;

/** Fingerprints of the covers any reseller already has for the product, newest first. */
export async function listCoverFingerprints(
  database: Database,
  supplierProductId: string,
): Promise<string[]> {
  const rows = await database
    .select({ fingerprint: drafts.coverFingerprint })
    .from(drafts)
    .where(
      and(
        eq(drafts.supplierProductId, supplierProductId),
        eq(drafts.status, "ready"),
        isNotNull(drafts.coverFingerprint),
      ),
    )
    .orderBy(desc(drafts.createdAt))
    .limit(MAX_COMPARED_COVERS);
  return rows.flatMap(({ fingerprint }) => (fingerprint === null ? [] : [fingerprint]));
}

/**
 * Covers of all resellers that spend the same hourly limit as this one: the ones paid since then,
 * the ones that may have been (a timeout, or a worker that died before saving the cost) and the
 * ones reserved before it that still run. Each run counts only the ones ahead of it, so several
 * workers starting together never go past the limit, and none is refused for a later one.
 */
export async function countCoversPaidOrAhead(
  database: Database,
  { draftId, since }: { draftId: string; since: Date },
): Promise<number> {
  const own = database
    .select({ createdAt: drafts.createdAt, id: drafts.id })
    .from(drafts)
    .where(eq(drafts.id, draftId));
  const [spent] = await database
    .select({ covers: sql<number>`count(*)`.mapWith(Number) })
    .from(drafts)
    .where(
      and(
        gte(drafts.createdAt, since),
        eq(drafts.kind, "photo"),
        eq(drafts.photoPosition, 0),
        or(
          isNotNull(drafts.costUsdNanos),
          eq(drafts.status, "ready"),
          eq(drafts.failureReason, "generation_failed"),
          and(eq(drafts.status, "pending"), sql`(${drafts.createdAt}, ${drafts.id}) < (${own})`),
        ),
      ),
    );
  return spent?.covers ?? 0;
}

export async function findListingAiDraftImage(database: Database, id: string) {
  const [row] = await database
    .select({ image: drafts.image, mimeType: drafts.imageMimeType })
    .from(drafts)
    .where(and(eq(drafts.id, id), eq(drafts.kind, "photo"), eq(drafts.status, "ready")));
  return row;
}

/**
 * AI spend per reseller since `since`, split by text and photos, for the admin costs screen;
 * with `tenantId`, only that reseller's row.
 */
export function listingAiDraftCostsByReseller(database: Database, since: Date, tenantId?: string) {
  const descriptionCost = sql`sum(${drafts.costUsdNanos}) filter (where ${drafts.kind} = 'description')`;
  const imageCost = sql`sum(${drafts.costUsdNanos}) filter (where ${drafts.kind} = 'photo')`;
  // A request still pending has no usage yet; only finished ones count as unmeasured.
  const finished = sql`${drafts.status} <> 'pending'`;

  return database
    .select({
      tenantId: drafts.tenantId,
      resellerName: organization.name,
      products: sql<number>`count(distinct ${drafts.supplierProductId})`.mapWith(Number),
      descriptionCostUsdNanos: sql<number>`coalesce(${descriptionCost}, 0)`.mapWith(Number),
      imageCostUsdNanos: sql<number>`coalesce(${imageCost}, 0)`.mapWith(Number),
      unmeasuredRequests:
        sql<number>`count(*) filter (where ${finished} and ${drafts.costUsdNanos} is null and ${drafts.failureReason} is distinct from 'source_unavailable' and ${drafts.failureReason} is distinct from 'not_configured')`.mapWith(
          Number,
        ),
      measuredRequests: sql<number>`count(${drafts.costUsdNanos})`.mapWith(Number),
    })
    .from(drafts)
    .innerJoin(organization, eq(organization.id, drafts.tenantId))
    .where(
      and(
        gte(drafts.createdAt, since),
        tenantId === undefined ? undefined : eq(drafts.tenantId, tenantId),
      ),
    )
    .groupBy(drafts.tenantId, organization.name)
    .orderBy(sql`coalesce(sum(${drafts.costUsdNanos}), 0) desc`, drafts.tenantId);
}

type TitleScope = { tenantId: string; supplierProductId: string };

/**
 * Other resellers' titles a new AI title may not repeat word for word: only the newest ones, so
 * a product with thousands of resellers never runs out of titles (decision of 21/12/2026).
 */
const DISTINCT_FROM_RECENT_TITLES = 50;

function otherResellerTitleRows(database: DatabaseExecutor, scope: TitleScope) {
  return database
    .select({ title: listings.title, familyName: listingFamilies.name })
    .from(listings)
    .leftJoin(listingFamilies, eq(listingFamilies.id, listings.familyId))
    .where(
      and(
        eq(listings.supplierProductId, scope.supplierProductId),
        ne(listings.tenantId, scope.tenantId),
      ),
    );
}

function recentOtherResellerTitleRows(database: DatabaseExecutor, scope: TitleScope) {
  return otherResellerTitleRows(database, scope)
    .orderBy(desc(listings.createdAt), desc(listings.id))
    .limit(DISTINCT_FROM_RECENT_TITLES);
}

/** The newest titles other resellers use for the product, newest first: the new one must differ. */
export async function listOtherResellersTitles(
  database: Database,
  scope: TitleScope,
): Promise<string[]> {
  const rows = await recentOtherResellerTitleRows(database, scope);
  return rows.flatMap(({ title, familyName }) =>
    familyName === null ? [title] : [title, familyName],
  );
}

/**
 * The newest AI titles accepted for the product, newest first, published or not. A new title may
 * not repeat them either: {@link completeListingAiDraft} would refuse it.
 */
export async function listAcceptedAiTitles(
  database: DatabaseExecutor,
  supplierProductId: string,
): Promise<string[]> {
  const rows = await database
    .select({ title: drafts.title })
    .from(drafts)
    .where(
      and(
        eq(drafts.supplierProductId, supplierProductId),
        eq(drafts.kind, "title"),
        eq(drafts.status, "ready"),
        or(ne(drafts.photoPosition, 1), isNotNull(drafts.familyId)),
      ),
    )
    .orderBy(desc(drafts.createdAt), desc(drafts.id))
    .limit(DISTINCT_FROM_RECENT_TITLES);
  return rows.flatMap(({ title }) => (title === null ? [] : [title]));
}

async function hasMatchingListingTitle(
  database: DatabaseExecutor,
  scope: TitleScope,
  wordKey: string,
): Promise<boolean> {
  const matches = (title: string | null) =>
    title !== null && listingTitleWordKey(title) === wordKey;
  const existing = await recentOtherResellerTitleRows(database, scope);
  if (existing.some(({ title, familyName }) => matches(title) || matches(familyName))) {
    return true;
  }

  const accepted = await listAcceptedAiTitles(database, scope.supplierProductId);
  return accepted.some(matches);
}

/** The AI titles a reseller already has for one title slot, so a rewrite says it another way. */
export async function listOwnAiTitles(
  database: Database,
  scope: {
    tenantId: string;
    supplierProductId: string;
    photoPosition: number;
    familyId: string | null;
  },
): Promise<string[]> {
  const rows = await database
    .select({ title: drafts.title })
    .from(drafts)
    .where(
      and(
        draftScope(scope.tenantId, scope.supplierProductId, scope.familyId),
        eq(drafts.kind, "title"),
        eq(drafts.photoPosition, scope.photoPosition),
        isNotNull(drafts.title),
      ),
    );
  return rows.flatMap(({ title }) => (title === null ? [] : [title]));
}

/** Read the exact family recorded when the title was reserved. */
export async function findListingFamilyName(
  database: Database,
  scope: { tenantId: string; familyId: string },
): Promise<string | null> {
  const [family] = await database
    .select({ name: listingFamilies.name })
    .from(listingFamilies)
    .where(
      and(eq(listingFamilies.tenantId, scope.tenantId), eq(listingFamilies.id, scope.familyId)),
    );
  return family?.name ?? null;
}

/** Whether any listing of the group already went out: its marketplace name can no longer change. */
export async function hasPublishedFamilyMember(
  database: Database,
  familyId: string,
): Promise<boolean> {
  const [published] = await database
    .select({ id: listingTargets.id })
    .from(listingTargets)
    .innerJoin(listings, eq(listings.id, listingTargets.listingId))
    .where(and(eq(listings.familyId, familyId), isNotNull(listingTargets.externalId)))
    .limit(1);
  return published !== undefined;
}

/** Puts the AI title and description on a listing before it goes out; undefined keeps a field. */
export async function putAiTextOnListing(
  database: Database,
  scope: { tenantId: string; listingId: string },
  text: { title?: string | undefined; description?: string | undefined },
): Promise<void> {
  const changes = {
    ...(text.title === undefined ? {} : { title: text.title }),
    ...(text.description === undefined ? {} : { description: text.description }),
  };

  if (Object.keys(changes).length === 0) {
    return;
  }

  await database
    .update(listings)
    .set(changes)
    .where(and(eq(listings.id, scope.listingId), eq(listings.tenantId, scope.tenantId)));
}

/** Names a reseller's colour/size group with the AI title before any of it goes out. */
export async function putAiNameOnListingFamily(
  database: Database,
  scope: { tenantId: string; familyId: string },
  name: string,
): Promise<void> {
  await database
    .update(listingFamilies)
    .set({ name })
    .where(
      and(
        eq(listingFamilies.id, scope.familyId),
        eq(listingFamilies.tenantId, scope.tenantId),
        notExists(
          database
            .select({ id: listingTargets.id })
            .from(listingTargets)
            .innerJoin(listings, eq(listings.id, listingTargets.listingId))
            .where(
              and(eq(listings.familyId, scope.familyId), isNotNull(listingTargets.externalId)),
            ),
        ),
      ),
    );
}

/**
 * The product whose AI title names a colour/size group: its first listing, so every member's
 * publication asks for (and waits on) the same single name.
 */
export async function findFamilyNamingProduct(
  database: Database,
  familyId: string,
): Promise<string | undefined> {
  const [first] = await database
    .select({ supplierProductId: listings.supplierProductId })
    .from(listings)
    .where(eq(listings.familyId, familyId))
    .orderBy(listings.createdAt, listings.id)
    .limit(1);
  return first?.supplierProductId;
}
