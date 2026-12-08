import { LISTING_AI_AUTOMATIC_ATTEMPT } from "@sellbridge/shared/listing-ai";
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, sql } from "drizzle-orm";
import type { Database } from "../client.ts";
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
/** A generation still pending after this long died with its worker; it frees its attempt. */
const STALE_PENDING_IN_MS = 10 * 60 * 1000;

type Draft = typeof drafts.$inferInsert;
export type ListingAiDraftKind = NonNullable<Draft["kind"]>;
export type ListingAiDraftFailure = NonNullable<Draft["failureReason"]>;
export type ListingAiDraftKey = Pick<
  Draft,
  "tenantId" | "supplierProductId" | "kind" | "photoPosition"
>;
export type ListingAiDraftResult = Pick<
  Draft,
  | "description"
  | "title"
  | "image"
  | "imageMimeType"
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

function sameKey(key: ListingAiDraftKey) {
  return and(
    eq(drafts.tenantId, key.tenantId),
    eq(drafts.supplierProductId, key.supplierProductId),
    eq(drafts.kind, key.kind),
    eq(drafts.photoPosition, key.photoPosition),
  );
}

async function expireStalePending(database: Database, tenantId: string, productId: string) {
  await database
    .update(drafts)
    .set({ status: "failed", failureReason: "generation_failed" })
    .where(
      and(
        eq(drafts.tenantId, tenantId),
        eq(drafts.supplierProductId, productId),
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
  await expireStalePending(database, request.tenantId, request.supplierProductId);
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
  await expireStalePending(database, request.tenantId, request.supplierProductId);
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
 * @param waitingReason - The reason a publication waiting for its AI cover carries.
 */
export async function findListingsHeldWithoutAiCredit(
  database: Database,
  waitingReason: string,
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
        and(eq(listingTargets.status, "pending"), eq(listingTargets.errorReason, waitingReason)),
      );
    return { creditRanOut, held: waiting?.held ?? 0 };
  }

  return { creditRanOut, held: 0 };
}

/**
 * Puts a gallery with the AI cover on a listing that still uses the supplier photos; a gallery the
 * reseller chose on the publish screen is never replaced.
 */
export async function putAiGalleryOnListing(
  database: Database,
  scope: { tenantId: string; listingId: string },
  imageUrls: readonly string[],
): Promise<void> {
  await database
    .update(listings)
    .set({ imageUrls: [...imageUrls] })
    .where(
      and(
        eq(listings.id, scope.listingId),
        eq(listings.tenantId, scope.tenantId),
        isNull(listings.imageUrls),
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

export async function completeListingAiDraft(
  database: Database,
  id: string,
  result: ListingAiDraftResult,
): Promise<void> {
  await database
    .update(drafts)
    .set({ ...result, status: "ready" })
    .where(and(eq(drafts.id, id), eq(drafts.status, "pending")));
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
export async function listListingAiDrafts(database: Database, tenantId: string, productId: string) {
  await expireStalePending(database, tenantId, productId);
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
      createdAt: drafts.createdAt,
    })
    .from(drafts)
    .where(and(eq(drafts.tenantId, tenantId), eq(drafts.supplierProductId, productId)))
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

const MAX_OTHER_TITLES = 50;

/**
 * Titles and group names other resellers already publish a product under, so a new AI title
 * never repeats one of them (decision of 07/12/2026: each reseller's listing is her own).
 */
export async function listOtherResellersTitles(
  database: Database,
  scope: { tenantId: string; supplierProductId: string },
): Promise<string[]> {
  const rows = await database
    .select({ title: listings.title, familyName: listingFamilies.name })
    .from(listings)
    .leftJoin(listingFamilies, eq(listingFamilies.id, listings.familyId))
    .where(
      and(
        eq(listings.supplierProductId, scope.supplierProductId),
        ne(listings.tenantId, scope.tenantId),
      ),
    )
    .limit(MAX_OTHER_TITLES);
  return rows.flatMap(({ title, familyName }) =>
    familyName === null ? [title] : [title, familyName],
  );
}

/** The AI titles a reseller already has for one title slot, so a rewrite says it another way. */
export async function listOwnAiTitles(
  database: Database,
  scope: { tenantId: string; supplierProductId: string; photoPosition: number },
): Promise<string[]> {
  const rows = await database
    .select({ title: drafts.title })
    .from(drafts)
    .where(
      and(
        eq(drafts.tenantId, scope.tenantId),
        eq(drafts.supplierProductId, scope.supplierProductId),
        eq(drafts.kind, "title"),
        eq(drafts.photoPosition, scope.photoPosition),
        isNotNull(drafts.title),
      ),
    );
  return rows.flatMap(({ title }) => (title === null ? [] : [title]));
}

/** The colour/size group a reseller publishes a product in; undefined for a plain listing. */
export async function findListingFamilyOfProduct(
  database: Database,
  scope: { tenantId: string; supplierProductId: string },
) {
  const [family] = await database
    .select({ id: listingFamilies.id, name: listingFamilies.name })
    .from(listings)
    .innerJoin(listingFamilies, eq(listingFamilies.id, listings.familyId))
    .where(
      and(
        eq(listings.tenantId, scope.tenantId),
        eq(listings.supplierProductId, scope.supplierProductId),
      ),
    )
    .limit(1);
  return family;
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
      and(eq(listingFamilies.id, scope.familyId), eq(listingFamilies.tenantId, scope.tenantId)),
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
