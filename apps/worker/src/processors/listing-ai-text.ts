import { recordPreparationFailure } from "@sellbridge/database/repositories/listings";
import type { Database } from "@sellbridge/database";
import {
  findFamilyNamingProduct,
  type TargetForPublishing,
  hasPublishedFamilyMember,
  listListingAiDrafts,
  putAiNameOnListingFamily,
  putAiTextOnListing,
  reserveAutomaticListingAiRetry,
} from "@sellbridge/database/repositories";
import {
  type CoverFailure,
  LISTING_AI_AUTOMATIC_ATTEMPT,
  LISTING_AI_DESCRIPTION_MODEL,
  latestCoverFailure,
  nextPublishCoverStep,
  PUBLISH_COVER_FAILURES_BEFORE_GIVING_UP,
} from "@sellbridge/shared/listing-ai";
import { isSupplierText } from "@sellbridge/shared/listing-ai-title";
import { logger } from "@sellbridge/shared/logger";
import { fitListingTitle } from "@sellbridge/shared/schemas";
import { UnrecoverableError } from "bullmq";
import type { ListingAiProviderKeys } from "../lib/listing-ai-provider.ts";
import { GROUP_TITLE_POSITION, PRODUCT_TITLE_POSITION } from "./listing-ai-title.ts";

/** Shown to the reseller while the publication waits; the AI credit is only told to the team. */
export const AI_TEXT_WAITING_REASON =
  "Estamos escrevendo o título e a descrição deste anúncio. Ele vai ao ar sozinho assim que ficarem prontos.";

export const AI_TEXT_HELD_REASON =
  "Não conseguimos escrever o título e a descrição deste produto, então o anúncio não foi publicado. A equipe do SellBridge já foi avisada e vai resolver.";

const DESCRIPTION_POSITION = 0;
/** How long a publication waits for a text the publish screen is still writing. */
const WAIT_FOR_RUNNING_TEXT_IN_MS = 60_000;
const CHECK_RUNNING_TEXT_EVERY_IN_MS = 2_000;

export interface AiTextDependencies {
  readonly database: Database;
  /** Runs one reserved AI draft now (the listing-ai-draft processor). */
  readonly runDraft: (draftId: string, textAttempt: number) => Promise<unknown>;
  readonly sleep?: (durationInMs: number) => Promise<void>;
  readonly now?: () => Date;
}

export interface TextPublication {
  readonly tenantId: string;
  readonly listingId: string;
  readonly productId: string;
  readonly listingTitle: string;
  readonly listingDescription: string;
  readonly supplierTitle: string;
  readonly supplierDescription: string;
  readonly familyId: string | null;
  readonly familyName: string | null;
  /** Failures before this moment (the last "Tentar de novo") no longer count; null counts all. */
  readonly triesFrom: Date | null;
}

export type AiTextOutcome =
  { readonly kind: "go" } | { readonly kind: "waiting" | "held"; readonly cause: string | null };

interface TextSlot {
  readonly tenantId: string;
  readonly productId: string;
  readonly familyId: string | null;
  readonly kind: "title" | "description";
  readonly position: number;
  readonly triesFrom: Date | null;
}

type SlotOutcome =
  | { readonly kind: "ready"; readonly text: string }
  | { readonly kind: "waiting" | "held"; readonly cause: string | null };

type DraftRow = Awaited<ReturnType<typeof listListingAiDrafts>>[number];

const GO: AiTextOutcome = { kind: "go" };

/**
 * The AI text step, only where the AI keys are set; elsewhere (the test site, a local machine)
 * listings keep the text they were created with, as before.
 */
export function aiTextWhenConfigured(
  keys: ListingAiProviderKeys | null,
  dependencies: AiTextDependencies,
): AiTextDependencies | undefined {
  if (keys === null) {
    logger.warn("listing_ai.text_disabled", {
      reason:
        "As chaves da IA dos anúncios não estão configuradas: os anúncios saem com o texto do fornecedor.",
    });
    return undefined;
  }

  return dependencies;
}

async function waitFor(durationInMs: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, durationInMs);
  });
}

async function slotRows(dependencies: AiTextDependencies, slot: TextSlot): Promise<DraftRow[]> {
  const rows = await listListingAiDrafts(
    dependencies.database,
    slot.tenantId,
    slot.productId,
    slot.familyId,
  );
  return rows.filter(
    ({ kind, photoPosition }) => kind === slot.kind && photoPosition === slot.position,
  );
}

/** The rows once no run is pending, waiting a while for one the publish screen started. */
async function settledRows(dependencies: AiTextDependencies, slot: TextSlot): Promise<DraftRow[]> {
  const sleep = dependencies.sleep ?? waitFor;
  let rows = await slotRows(dependencies, slot);
  let waitedInMs = 0;

  while (
    rows.some(({ status }) => status === "pending") &&
    waitedInMs < WAIT_FOR_RUNNING_TEXT_IN_MS
  ) {
    await sleep(CHECK_RUNNING_TEXT_EVERY_IN_MS);
    waitedInMs += CHECK_RUNNING_TEXT_EVERY_IN_MS;
    rows = await slotRows(dependencies, slot);
  }

  return rows;
}

function textOf(row: DraftRow, slot: TextSlot): string | null {
  return slot.kind === "title" ? row.title : row.description;
}

/** The automatic text when ready, else the newest ready version the reseller asked for. */
function readyText(rows: readonly DraftRow[], slot: TextSlot): string | undefined {
  const ready = rows.filter((row) => row.status === "ready" && textOf(row, slot) !== null);
  const chosen =
    ready.find(({ attempt }) => attempt === LISTING_AI_AUTOMATIC_ATTEMPT) ?? ready.at(-1);
  return chosen === undefined ? undefined : (textOf(chosen, slot) ?? undefined);
}

function automaticFailures(rows: readonly DraftRow[], triesFrom: Date | null): CoverFailure[] {
  return rows
    .filter(
      ({ attempt, status, createdAt }) =>
        attempt === LISTING_AI_AUTOMATIC_ATTEMPT &&
        status === "failed" &&
        (triesFrom === null || createdAt >= triesFrom),
    )
    .map(({ failureReason, createdAt }) => ({ reason: failureReason, failedAt: createdAt }));
}

async function startAutomaticText(
  dependencies: AiTextDependencies,
  slot: TextSlot,
  textAttempt: number,
) {
  const reservation = await reserveAutomaticListingAiRetry(dependencies.database, {
    tenantId: slot.tenantId,
    supplierProductId: slot.productId,
    familyId: slot.familyId,
    kind: slot.kind,
    photoPosition: slot.position,
    model: LISTING_AI_DESCRIPTION_MODEL,
    sourceImageUrl: null,
  });

  if (reservation.outcome !== "reserved") {
    return;
  }

  logger.info("listing_ai.text_requested_by_publish", {
    tenantId: slot.tenantId,
    draftId: reservation.id,
    kind: slot.kind,
  });
  await dependencies.runDraft(reservation.id, textAttempt);
}

/**
 * A text our own checks refused is written again at once: waiting changes nothing, and one refused
 * text of a group held all its colours and sizes for half an hour. An AI that is down still waits,
 * or a short outage would use up every try and stop the publication for good.
 */
function mayWriteAgainAtOnce(failures: readonly CoverFailure[], now: Date): boolean {
  return (
    nextPublishCoverStep(failures, now) !== "give_up" &&
    latestCoverFailure(failures) === "unsupported_claims"
  );
}

/**
 * One AI text: reused when ready, else written now, again at once while our checks refuse it; any
 * other failure waits, and after 3 the publication gives up.
 */
async function prepareSlot(dependencies: AiTextDependencies, slot: TextSlot): Promise<SlotOutcome> {
  const now = dependencies.now ?? (() => new Date());
  let rows = await settledRows(dependencies, slot);
  let failures = automaticFailures(rows, slot.triesFrom);

  let mayWrite =
    nextPublishCoverStep(failures, now()) === "try_now" || mayWriteAgainAtOnce(failures, now());
  let tries = 0;

  while (
    mayWrite &&
    readyText(rows, slot) === undefined &&
    tries < PUBLISH_COVER_FAILURES_BEFORE_GIVING_UP
  ) {
    // Automatic reservations use attempt 0 for quota accounting. Vary the prompt by retry count.
    await startAutomaticText(dependencies, slot, failures.length);
    rows = await settledRows(dependencies, slot);
    failures = automaticFailures(rows, slot.triesFrom);
    mayWrite = mayWriteAgainAtOnce(failures, now());
    tries += 1;
  }

  const text = readyText(rows, slot);

  if (text !== undefined) {
    return { kind: "ready", text };
  }

  const kind = nextPublishCoverStep(failures, now()) === "give_up" ? "held" : "waiting";
  return { kind, cause: latestCoverFailure(failures) };
}

function combined(outcomes: readonly SlotOutcome[]): AiTextOutcome {
  const stopped =
    outcomes.find(({ kind }) => kind === "held") ?? outcomes.find(({ kind }) => kind === "waiting");

  if (stopped === undefined || stopped.kind === "ready") {
    return GO;
  }

  return { kind: stopped.kind, cause: stopped.cause };
}

function slotFor(publication: TextPublication, kind: TextSlot["kind"], position: number): TextSlot {
  return {
    tenantId: publication.tenantId,
    productId: publication.productId,
    familyId: null,
    kind,
    position,
    triesFrom: publication.triesFrom,
  };
}

/** The group's name, written once for all its members and never after one of them went out. */
async function prepareGroupName(
  dependencies: AiTextDependencies,
  publication: TextPublication,
): Promise<SlotOutcome | null> {
  const { familyId, familyName } = publication;

  if (familyId === null || familyName === null) {
    return null;
  }

  if (await hasPublishedFamilyMember(dependencies.database, familyId)) {
    return null;
  }

  const namingProductId = await findFamilyNamingProduct(dependencies.database, familyId);

  if (namingProductId === undefined) {
    return null;
  }

  const outcome = await prepareSlot(dependencies, {
    ...slotFor(publication, "title", GROUP_TITLE_POSITION),
    productId: namingProductId,
    familyId,
  });

  if (outcome.kind === "ready" && outcome.text !== familyName) {
    await putAiNameOnListingFamily(
      dependencies.database,
      { tenantId: publication.tenantId, familyId },
      outcome.text,
    );
  }

  return outcome;
}

/**
 * Makes sure a publication goes out with the reseller's own AI title and description (decisions
 * of 07/12 and 08/12/2026), in every publish path: a text still equal to the supplier's is
 * replaced by the AI's; a text the reseller or the AI already wrote is kept. When the AI could
 * not write it, the publication waits and a later pass tries again; it never goes out with the
 * supplier's text.
 */
export async function prepareAiText(
  dependencies: AiTextDependencies,
  publication: TextPublication,
): Promise<AiTextOutcome> {
  const needsTitle =
    isSupplierText(publication.listingTitle, publication.supplierTitle) ||
    isSupplierText(publication.listingTitle, fitListingTitle(publication.supplierTitle));
  const needsDescription = isSupplierText(
    publication.listingDescription,
    publication.supplierDescription,
  );
  const [title, description, groupName] = await Promise.all([
    needsTitle
      ? prepareSlot(dependencies, slotFor(publication, "title", PRODUCT_TITLE_POSITION))
      : null,
    needsDescription
      ? prepareSlot(dependencies, slotFor(publication, "description", DESCRIPTION_POSITION))
      : null,
    prepareGroupName(dependencies, publication),
  ]);

  await putAiTextOnListing(
    dependencies.database,
    { tenantId: publication.tenantId, listingId: publication.listingId },
    {
      title: title?.kind === "ready" ? title.text : undefined,
      description: description?.kind === "ready" ? description.text : undefined,
    },
  );

  return combined([title, description, groupName].filter((outcome) => outcome !== null));
}

type PublishRow = TargetForPublishing;

function textPublication(row: PublishRow): TextPublication {
  return {
    tenantId: row.listing.tenantId,
    listingId: row.listing.id,
    productId: row.product.id,
    listingTitle: row.listing.title,
    listingDescription: row.listing.description,
    supplierTitle: row.product.title,
    supplierDescription: row.product.description,
    familyId: row.listing.familyId,
    familyName: row.familyName,
    triesFrom: row.target.coverTriesFrom,
  };
}

/**
 * Holds a publication until the AI wrote its text (every product of a Shopee group, which goes
 * out as one item): it stays pending, so the publish recovery sweep runs it again, or it stops
 * for good after the AI failed three times. Null when everything is written and it may go out.
 */
export async function holdUntilAiText(
  database: Database,
  aiText: AiTextDependencies | undefined,
  rows: readonly PublishRow[],
  holder: PublishRow,
): Promise<"waiting_for_text" | null> {
  if (aiText === undefined) {
    return null;
  }

  const outcomes = await Promise.all(
    rows.map((row) => prepareAiText(aiText, textPublication(row))),
  );
  const stopped =
    outcomes.find(({ kind }) => kind === "held") ?? outcomes.find(({ kind }) => kind === "waiting");

  if (stopped === undefined || stopped.kind === "go") {
    return null;
  }

  const context = {
    tenantId: holder.target.tenantId,
    listingTargetId: holder.target.id,
    listingId: holder.listing.id,
    cause: stopped.cause,
  };

  if (stopped.kind === "held") {
    logger.error("listing_ai.text_gave_up", {
      ...context,
      reason: "A IA falhou várias vezes no título ou na descrição; o anúncio não foi publicado.",
    });
    await recordPreparationFailure(database, rows, AI_TEXT_HELD_REASON, true);
    throw new UnrecoverableError(AI_TEXT_HELD_REASON);
  }

  if (holder.target.errorReason !== AI_TEXT_WAITING_REASON) {
    logger.warn("listing_ai.text_waiting", context);
  }

  await recordPreparationFailure(database, rows, AI_TEXT_WAITING_REASON, false);
  return "waiting_for_text";
}
