import { BRAZIL_TIME_ZONE, brazilDay, brazilianDate } from "@sellbridge/shared/brazil-time";
import { freeText, sliceWholeCharacters } from "@sellbridge/shared/schemas";
import {
  SHOPEE_BANNED_NEXT_STEP,
  SHOPEE_BANNED_NOTICE_START,
} from "@sellbridge/shared/shopee-attributes";
import { z } from "zod";
import { requestShop } from "./client.ts";
import type { ShopeeItemLookup } from "./item-gone.ts";

/** Why Shopee banned an item, as v2.product.get_item_violation_info tells it. */
export interface ShopeeItemViolation {
  /** One of Shopee's fixed violation types, in Shopee's English words. */
  readonly type: string;
  /** Shopee's own free text, often in English. */
  readonly reason: string;
  /** What Shopee suggests changing, in Shopee's own free text. */
  readonly suggestion: string;
  /** When Shopee asks the fix by; null when Shopee gave no deadline. */
  readonly fixDeadline: Date | null;
}

/** Long enough for Shopee's sentences, short enough that a card stays readable. */
const MAX_SHOPEE_TEXT_LENGTH = 150;

/**
 * Shopee's text goes on a card as one line: line breaks and runs of spaces collapse, and a very
 * long text is cut instead of refused, since the rest of the answer is still worth showing.
 */
const shopeeText = freeText()
  .nullish()
  .transform((value) =>
    sliceWholeCharacters((value ?? "").replace(/\s+/g, " ").trim(), MAX_SHOPEE_TEXT_LENGTH),
  );

/** "Action required deadline. Empty if no deadline": a Unix time in seconds, 0 or "" for none. */
const unixSeconds = z
  .union([z.number(), z.literal("")])
  .nullish()
  .transform((value) =>
    typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null,
  );

const violationDetailSchema = z.object({
  violation_type: shopeeText,
  violation_reason: shopeeText,
  suggestion: shopeeText,
  fix_deadline_time: unixSeconds,
  update_time: unixSeconds,
});

const itemViolationSchema = z.object({
  item_list: z
    .array(
      z.object({
        item_id: z.number().int().positive(),
        item_status_details: z.array(violationDetailSchema).nullish(),
      }),
    )
    .default([]),
});

type ViolationDetail = z.infer<typeof violationDetailSchema>;

const MILLISECONDS_PER_SECOND = 1_000;

/** The detail Shopee updated last: the one that holds the item banned now. */
function latestDetail(details: readonly ViolationDetail[]): ViolationDetail | null {
  const sorted = details.toSorted(
    (first, second) => (second.update_time ?? 0) - (first.update_time ?? 0),
  );
  return sorted[0] ?? null;
}

function toViolation(detail: ViolationDetail): ShopeeItemViolation | null {
  const isEmpty =
    detail.violation_type === "" && detail.violation_reason === "" && detail.suggestion === "";
  if (isEmpty) {
    return null;
  }
  const deadline = detail.fix_deadline_time;
  return {
    type: detail.violation_type,
    reason: detail.violation_reason,
    suggestion: detail.suggestion,
    fixDeadline: deadline === null ? null : new Date(deadline * MILLISECONDS_PER_SECOND),
  };
}

/**
 * Reads why Shopee banned the item. Null when Shopee lists no violation for it.
 *
 * @throws {AppError} When Shopee refuses or fails the call (the caller keeps its own text).
 */
export async function readItemViolation(
  lookup: ShopeeItemLookup,
): Promise<ShopeeItemViolation | null> {
  const result = await requestShop(lookup.context, {
    accessToken: lookup.store.accessToken,
    shopId: lookup.store.externalShopId,
    method: "GET",
    path: "/api/v2/product/get_item_violation_info",
    payload: "response",
    schema: itemViolationSchema,
    query: { item_id_list: String(lookup.itemId) },
  });
  const item = result.item_list.find((entry) => entry.item_id === lookup.itemId);
  const detail = latestDetail(item?.item_status_details ?? []);
  return detail === null ? null : toViolation(detail);
}

/** Shopee's fixed violation types, in the reseller's words. */
const VIOLATION_TYPE_LABELS: Readonly<Record<string, string>> = {
  "Prohibited Listing": "produto proibido na Shopee",
  "Counterfeit and IP Infringement": "falsificação ou uso de marca sem autorização",
  Spam: "anúncio repetido ou com informação enganosa",
  "Inappropriate Image": "foto não permitida pela Shopee",
  "Insufficient Information": "faltam informações no anúncio",
  "Mall Listing Improvement": "o anúncio precisa de ajustes para a Shopee Mall",
  "Other Listing Improvement": "o anúncio precisa de ajustes",
};

const timeFormat = new Intl.DateTimeFormat("pt-BR", {
  timeZone: BRAZIL_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function deadlineLine(deadline: Date | null, now: Date): string | null {
  if (deadline === null || deadline.getTime() <= now.getTime()) {
    return null;
  }
  const day = brazilianDate(brazilDay(deadline));
  return `Prazo para corrigir: até ${day} às ${timeFormat.format(deadline)}.`;
}

/** Unknown types are left unnamed: Shopee may add a type this list does not translate yet. */
function firstLine(type: string): string {
  const label = Object.hasOwn(VIOLATION_TYPE_LABELS, type)
    ? VIOLATION_TYPE_LABELS[type]
    : undefined;
  return `${SHOPEE_BANNED_NOTICE_START} ${label ?? "ele saiu do ar"}.`;
}

function quotedLine(label: string, text: string): string | null {
  return text === "" ? null : `${label}: “${text}”`;
}

/**
 * The notice of a banned publication: Shopee's reason, one item per line. Shopee's own sentences
 * stay quoted and labelled as Shopee's, since they may be in English; a passed deadline is left
 * out.
 */
export function bannedItemMessage(violation: ShopeeItemViolation, now: Date): string {
  const lines = [
    firstLine(violation.type),
    quotedLine("Motivo da Shopee", violation.reason),
    quotedLine("A Shopee pede", violation.suggestion),
    deadlineLine(violation.fixDeadline, now),
    SHOPEE_BANNED_NEXT_STEP,
  ];
  return lines.filter((line) => line !== null).join("\n");
}
