import { createHash } from "node:crypto";
import type { ProblemArea, ProblemService } from "../domain/problem-areas.ts";
import { hideAiServiceNames } from "./ai-service-names.ts";
import { isSensitiveLogKey, type ProblemLogEntry } from "./logger.ts";

/** One occurrence of a problem, ready to be stored: nothing secret or personal is left in it. */
export interface CapturedProblem {
  service: ProblemService;
  event: string;
  area: ProblemArea;
  /** Short and readable: the reason shown to the customer, or the error's own message. */
  message: string;
  /** Same service, event and message (ids and numbers aside) give the same fingerprint. */
  fingerprint: string;
  tenantId: string | null;
  storeConnectionId: string | null;
  listingTargetId: string | null;
  /** The log fields, redacted and size-bounded, for the detail screen. */
  context: Record<string, unknown>;
  occurredAt: Date;
}

const MAXIMUM_MESSAGE_LENGTH = 300;
const MAXIMUM_STRING_LENGTH = 2000;
const MAXIMUM_DEPTH = 4;
const MAXIMUM_ARRAY_ITEMS = 20;
const MAXIMUM_OBJECT_KEYS = 40;
const FINGERPRINT_TEXT_LENGTH = 200;
const REDACTED = "[redacted]";
const LOG_ENVELOPE_KEYS: ReadonlySet<string> = new Set(["level", "event", "time"]);

// The client logs the path with its query string (category, price, package).
const FEE_QUOTE_PATH =
  /^\/(?:sites\/MLB\/listing_prices|users\/\d+\/shipping_options\/free)(?:\?|$)/;

function isFeeQuotePath(path: unknown): boolean {
  return typeof path === "string" && FEE_QUOTE_PATH.test(path);
}

const CLAIM_SEARCH_PATH = /^\/post-purchase\/v1\/claims\/search(?:\?|$)/;

/** Fee quotes and the nightly claims reading: the refusals the team cannot see any other way. */
function isRecordedRefusalPath(path: unknown): boolean {
  return isFeeQuotePath(path) || (typeof path === "string" && CLAIM_SEARCH_PATH.test(path));
}

/** What stops a label; a session, access or form refusal is only a request that was wrong. */
const RECORDED_LABEL_REFUSALS: ReadonlySet<string> = new Set([
  "UNEXPECTED",
  "CONFLICT",
  "EXTERNAL_PROVIDER",
  "EXTERNAL_PROVIDER_AUTH",
]);

/**
 * Warnings that are problems the team must see. A publication that failed for good is the case
 * the reseller found before the team on 12/11/2026; retries and refused requests stay out.
 */
const RECORDED_WARNINGS: Readonly<Record<string, (fields: Record<string, unknown>) => boolean>> = {
  "listing.publish_failed": (fields) => fields.isFinal === true,
  "listing.sync_failed": () => true,
  "listing.description_resend_failed": () => true,
  // A buyer's claim on a SellBridge sale: the team sees it open and when the marketplace mediates.
  "claim.opened": () => true,
  "claim.mediation": () => true,
  // A Bling of another company refused at connection: its notes would go out in that name.
  "bling.other_company_refused": () => true,
  // A parcel stuck because its supplier has no approved receiving account (rule of 18/11/2026).
  "supplier_payments.receiving_account_missing": () => true,
  // SellBridge's 4% did not reach its Asaas wallet whole, or the hourly check could not read it all.
  "asaas.payment_fee_mismatch": () => true,
  "asaas.payment_fee_check_incomplete": () => true,
  // A sale the periodic order check brought in: its notice was lost, which the team must know.
  "order.found_by_check": () => true,
  // Failures a worker ends on its own without throwing, so no job failure reports them (29/11/2026).
  "order.auto_forward_gave_up": () => true,
  "order.auto_forward_deferred": () => true,
  "store.held_event_check_failed": () => true,
  // Warned once, in the order check round right after the store lost its access.
  "store.order_check_without_access": () => true,
  "erp.catalog_read_unconfigured": () => true,
  "erp.catalog_export_unconfigured": () => true,
  // Failures that leave a reseller stuck with no one told (inventory of 04/12/2026).
  "listing.shopee_group_failed": (fields) => fields.final === true,
  "listing.publication_stalled": () => true,
  "erp.invoice_needs_attention": () => true,
  "erp.token_refresh_failed": (fields) => fields.expired === true,
  "reseller_invoice.issue_stopped": () => true,
  // A cancelled order needs no note; any other skip leaves the sale without our note on Shopee.
  "shopee.invoice_not_taken": (fields) => fields.orderStatus !== "CANCELLED",
  "shopee.unexpected_response": () => true,
  "mercado_livre.unexpected_response": () => true,
  "tiktok_shop.unexpected_response": () => true,
  "mercado_livre.fee_quote_failed": () => true,
  // Mercado Livre's own words on why it refused, beside the fee quote or claims reading that failed.
  "mercado_livre.refused": (fields) => isRecordedRefusalPath(fields.path),
  "supplier_panel.mercado_livre_lookup_failed": () => true,
  "shipment.tracking_failed": () => true,
  "claim.sweep_claim_failed": () => true,
  "claim.sweep_store_failed": () => true,
  // A connected store left out of the claims reading: its token expired and was not renewed.
  "claim.sweep_store_skipped": () => true,
  // A label refused by a rule of ours or by the marketplace: the person saw why, support did not.
  "web.label_refused": (fields) =>
    typeof fields.code === "string" &&
    RECORDED_LABEL_REFUSALS.has(fields.code) &&
    fields.notReleased !== true,
  "supplier_panel.label_refused": () => true,
  // A label still not released after the last automatic check: nothing else reports it (07/12/2026).
  "web.label_slow": () => true,
  // An Asaas refusal (4xx) will not pass on a retry: the reseller cannot subscribe until fixed.
  "billing.asaas_failed": (fields) => isPermanentRefusalStatus(fields.status),
  // Ended at Asaas but still active here until the next read of the subscription.
  "billing.cancellation_not_stored": () => true,
  "asaas.plan_charges_incomplete": () => true,
  "mercado_pago.payment_refused": () => true,
  "mercado_pago.payment_mismatch": () => true,
  // A payment notice refused for its token or signature: every notice after it is lost too.
  "asaas.notice_unauthorized": () => true,
  "billing.notice_unauthorized": () => true,
  "mercado_pago.webhook_rejected": (fields) => fields.reason === "signature",
};

const TOO_MANY_REQUESTS_STATUS = 429;

function isPermanentRefusalStatus(status: unknown): boolean {
  return (
    typeof status === "number" &&
    status >= 400 &&
    status < 500 &&
    status !== TOO_MANY_REQUESTS_STATUS
  );
}

interface AreaRule {
  area: ProblemArea;
  events: RegExp;
  queues: RegExp;
}

/** First match wins: "listing.sync_failed" is a sync problem before it is a listing one. */
const AREA_RULES: readonly AreaRule[] = [
  { area: "claims", events: /^claim\./, queues: /^marketplace-claim-sweep$/ },
  { area: "sync", events: /^listing\.sync|stock|price_sync/, queues: /stock-price-sync/ },
  {
    area: "publishing",
    events: /^listing\.|^listing_ai\.|publish|description/,
    queues: /^publish-|^listing-ai-/,
  },
  { area: "invoices", events: /^erp\.|^bling\.|invoice|nfe|fiscal/, queues: /^erp-/ },
  {
    area: "payments",
    events: /^billing\.|^mercado_pago\.|payment|payout|subscription/,
    queues: /payment/,
  },
  {
    area: "email",
    events: /^email\.|email|confirmation_link|verification/,
    queues: /notification-delivery/,
  },
  {
    area: "orders",
    events:
      /^order|^fulfillment\.|^shipment\.|^supplier_panel\.|^store\.order|^store\.held_event|^webhook\.(enqueue|rejected)|reservation|reserve|label/,
    queues: /^webhook-event|^order-|shipment-tracking/,
  },
];

const UUID_BODY = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;
const UUID_PATTERN = new RegExp(`^${UUID_BODY.source}$`, "i");
const FORMATTED_PHONE = /(?:\+55\s?)?(?:(?:\(\d{2}\)|\b\d{2})[\s-]?)?\b\d{4,5}-\d{4}\b/;
const FORMATTED_POSTAL_CODE = /\b\d{5}-\d{3}\b/;

/** Values that look like secrets or personal data, wherever they sit in a message or a field. */
const SCRUBBERS: readonly { pattern: RegExp; replace: (match: string) => string }[] = [
  { pattern: /Bearer\s+[^\s"',]+/gi, replace: () => `Bearer ${REDACTED}` },
  { pattern: /eyJ[\w-]+\.[\w-]+\.[\w-]+/g, replace: () => REDACTED },
  {
    pattern: /(https?:\/\/[^\s?"']+)\?[^\s"']*/g,
    replace: (match) => `${match.split("?")[0]}?${REDACTED}`,
  },
  { pattern: /[\w.%+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}\b/g, replace: () => REDACTED },
  { pattern: /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, replace: () => REDACTED },
  // A marketplace item id has 11 digits too ("the product 22912345678 status is abnormal"): it is
  // what support needs to find the listing, so a number right after "product" or "item" stays.
  {
    pattern: /(?<!\b(?:product|item)[\s:=#"]*)\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/gi,
    replace: () => REDACTED,
  },
  { pattern: /\b[\w-]{32,}\b/g, replace: (match) => (isUuid(match) ? match : REDACTED) },
  // Match a whole UUID first so its digit groups are never mistaken for a phone or postal code.
  {
    pattern: new RegExp(
      String.raw`\b${UUID_BODY.source}\b|${FORMATTED_PHONE.source}|${FORMATTED_POSTAL_CODE.source}`,
      "gi",
    ),
    replace: (match) => (isUuid(match) ? match : REDACTED),
  },
];

function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

/** Removes e-mails, CPF/CNPJ, formatted phones and CEPs, tokens and URL query strings from free text. */
export function scrubText(text: string): string {
  let scrubbed = text;
  for (const scrubber of SCRUBBERS) {
    scrubbed = scrubbed.replace(scrubber.pattern, scrubber.replace);
  }
  return hideAiServiceNames(scrubbed);
}

function truncate(text: string, length: number): string {
  if (text.length <= length) {
    return text;
  }
  return `${text.slice(0, length - 1)}…`;
}

function sanitizeValue(key: string, value: unknown, depth: number): unknown {
  if (isSensitiveLogKey(key)) {
    return REDACTED;
  }
  if (typeof value === "string") {
    return truncate(scrubText(value), MAXIMUM_STRING_LENGTH);
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  if (depth >= MAXIMUM_DEPTH) {
    return "[…]";
  }
  if (Array.isArray(value)) {
    return value
      .slice(0, MAXIMUM_ARRAY_ITEMS)
      .map((item: unknown) => sanitizeValue("", item, depth + 1));
  }
  return sanitizeObject(value, depth + 1);
}

function sanitizeObject(value: object, depth: number): Record<string, unknown> {
  const entries = Object.entries(value)
    .slice(0, MAXIMUM_OBJECT_KEYS)
    .map(([key, item]): [string, unknown] => [key, sanitizeValue(key, item, depth)]);
  return Object.fromEntries(entries);
}

/**
 * The capture-time redaction again (sensitive field names, e-mails, CPF/CNPJ, tokens, URL query
 * strings), for stored rows leaving the site: rows saved before a rule existed are cleaned too.
 */
export function redactProblemContext(context: Record<string, unknown>): Record<string, unknown> {
  return sanitizeObject(context, 0);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringField(fields: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = fields[key];
    if (typeof value === "string" && value.trim() !== "") {
      return value;
    }
  }
  return null;
}

/** A record id as the tables and Better Auth make them: letters, digits, "-" and "_". */
const RECORD_ID_PATTERN = /^[\w-]{1,64}$/;

/**
 * The account id, read before the scrubbers: a Better Auth id is 32 letters and digits, the
 * shape the token scrubber removes, and the problem would then name no customer.
 */
function tenantIdOf(fields: Record<string, unknown>): string | null {
  const value = fields.tenantId;
  if (typeof value !== "string" || !RECORD_ID_PATTERN.test(value)) {
    return null;
  }
  return value;
}

/** The error's own message, from `error`, `diagnostic` or `cause` as the logger wrote them. */
function errorMessage(fields: Record<string, unknown>): string | null {
  for (const key of ["error", "diagnostic", "cause"]) {
    const value = fields[key];
    if (isRecord(value)) {
      const message = stringField(value, "message");
      if (message !== null) {
        return message;
      }
    }
    if (typeof value === "string" && value.trim() !== "") {
      return value;
    }
  }
  return null;
}

/** Classifies by the log event first, then by the worker queue the job ran in. */
export function problemAreaOf(event: string, queue: string | null): ProblemArea {
  const byEvent = AREA_RULES.find((rule) => rule.events.test(event));
  if (byEvent !== undefined) {
    return byEvent.area;
  }
  if (queue === null) {
    return "other";
  }
  return AREA_RULES.find((rule) => rule.queues.test(queue))?.area ?? "other";
}

function normalizedForFingerprint(text: string): string {
  return text
    .toLowerCase()
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, ":id")
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, FINGERPRINT_TEXT_LENGTH);
}

/**
 * Groups repeats of the same problem: ids, counts and amounts in the message do not split it.
 * A `problemKey` the log names (one parcel's payment, say) keeps each such case on its own row,
 * for problems the team settles one by one.
 */
export function problemFingerprint(
  service: ProblemService,
  event: string,
  text: string,
  problemKey: string | null = null,
): string {
  const base = `${service}|${event}|${normalizedForFingerprint(text)}`;
  const key = problemKey === null ? base : `${base}|${problemKey}`;
  return createHash("sha256").update(key).digest("hex").slice(0, 32);
}

function shouldRecord(entry: ProblemLogEntry, fields: Record<string, unknown>): boolean {
  if (entry.level === "error") {
    return true;
  }
  const accepts = RECORDED_WARNINGS[entry.event];
  return accepts !== undefined && accepts(fields);
}

function parseLine(line: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(line);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function contextOf(fields: Record<string, unknown>): Record<string, unknown> {
  const withoutEnvelope = Object.fromEntries(
    Object.entries(fields).filter(([key]) => !LOG_ENVELOPE_KEYS.has(key)),
  );
  return sanitizeObject(withoutEnvelope, 0);
}

/**
 * Turns a warning or error log entry into a problem to store, or null when it is not one the
 * team must see (or the line cannot be read). The entry was already redacted by the logger;
 * values that still look personal or secret are removed here too.
 */
export function captureProblem(
  entry: ProblemLogEntry,
  service: ProblemService,
  occurredAt: Date,
): CapturedProblem | null {
  const fields = parseLine(entry.line);
  if (fields === null || !shouldRecord(entry, fields)) {
    return null;
  }
  const context = contextOf(fields);
  const rawError = errorMessage(context);
  const reason = stringField(context, "reason");
  const message = truncate(reason ?? rawError ?? entry.event, MAXIMUM_MESSAGE_LENGTH);
  return {
    service,
    event: entry.event,
    area: problemAreaOf(entry.event, stringField(context, "queue")),
    message,
    fingerprint: problemFingerprint(
      service,
      entry.event,
      rawError ?? message,
      // Read before the scrubbers too: it is only hashed, and an account id must keep its row.
      stringField(fields, "problemKey"),
    ),
    tenantId: tenantIdOf(fields),
    storeConnectionId: stringField(context, "storeConnectionId", "storeId"),
    listingTargetId: stringField(context, "listingTargetId", "targetId"),
    context,
    occurredAt,
  };
}
