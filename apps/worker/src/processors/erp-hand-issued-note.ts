import type { Database } from "@sellbridge/database";
import {
  isErpInvoiceTakenByAnotherNote,
  type ShipmentInvoiceWork,
} from "@sellbridge/database/repositories";
import {
  BLING_INVOICE_PAGE_SIZE,
  type BlingClient,
  type BlingInvoice,
} from "@sellbridge/marketplaces/bling";
import { brazilDay } from "@sellbridge/shared/brazil-time";
import { blingInvoiceOutcome } from "@sellbridge/shared/supplier-invoice";

/** Five pages of Bling notes since the order: more than that and the search gives up. */
export const MAX_HAND_ISSUED_SEARCH_PAGES = 5;

/**
 * Without the buyer's name every note since the order is opened one by one: past this many the
 * search gives up rather than call Bling for each.
 */
export const MAX_UNNAMED_NOTES_CHECKED = 100;

/** What the search found in the supplier's Bling for an order whose note it may have issued. */
export type HandIssuedNoteSearch =
  | { readonly kind: "none" }
  | { readonly kind: "standing"; readonly invoiceId: number; readonly invoice: BlingInvoice }
  | { readonly kind: "several_standing" }
  | { readonly kind: "unsent" }
  | { readonly kind: "unsure" };

interface MatchedNote {
  readonly id: number;
  readonly invoice: BlingInvoice;
  /** It names someone else, so it may be this order's note or another sale of the same goods. */
  readonly uncertain: boolean;
}

/** Same name whatever the case, accents or extra spaces: "JOSÉ  silva" is "jose silva". */
export function comparableName(name: string): string {
  return name
    .normalize("NFD")
    .replaceAll(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replaceAll(/\s+/g, " ")
    .trim();
}

function quantityBySku(lines: readonly { sku: string; quantity: number | null }[]) {
  const quantities = new Map<string, number>();
  for (const line of lines) {
    quantities.set(line.sku, (quantities.get(line.sku) ?? 0) + (line.quantity ?? 0));
  }
  return quantities;
}

function sameProducts(work: ShipmentInvoiceWork, invoice: BlingInvoice): boolean {
  const expected = quantityBySku(work.lines);
  const found = quantityBySku(
    invoice.lines.map((line) => ({ sku: line.sku, quantity: line.quantity ?? null })),
  );
  if (expected.size === 0 || expected.size !== found.size) {
    return false;
  }
  return [...expected].every(([sku, quantity]) => found.get(sku) === quantity);
}

function sameTotal(work: ShipmentInvoiceWork, invoice: BlingInvoice): boolean {
  const totalCents = invoice.totalCents ?? null;
  if (totalCents === null || totalCents <= 0) {
    return false;
  }
  const soldCents = work.lines.reduce((sum, line) => sum + line.unitPriceCents * line.quantity, 0);
  const costCents = work.lines.reduce((sum, line) => sum + line.unitCostCents * line.quantity, 0);
  return totalCents === soldCents || totalCents === costCents;
}

/** A note of this order: its products are the parcel's, or its total is what was sold or paid. */
export function isNoteOfOrder(work: ShipmentInvoiceWork, invoice: BlingInvoice): boolean {
  return sameProducts(work, invoice) || sameTotal(work, invoice);
}

function decide(matches: readonly MatchedNote[]): HandIssuedNoteSearch {
  const outcomes = matches
    .map((match) => ({ ...match, outcome: blingInvoiceOutcome(match.invoice.situacao) }))
    .filter((match) => match.outcome !== "cancelled");
  const full = outcomes.filter((match) => !match.uncertain);
  const standing = full.filter(
    (match) => match.outcome === "authorized" || match.outcome === "waiting",
  );
  if (standing.length > 1) {
    return { kind: "several_standing" };
  }
  const [only] = standing;
  if (only !== undefined) {
    return { kind: "standing", invoiceId: only.id, invoice: only.invoice };
  }
  const unsent = full.some((match) => match.outcome === "editable" || match.outcome === "refused");
  if (unsent) {
    return { kind: "unsent" };
  }
  return outcomes.length > 0 ? { kind: "unsure" } : { kind: "none" };
}

/**
 * A note naming the buyer or the reseller is this order's when its products or its total agree.
 * Without the buyer's name a note to anyone else that agrees is uncertain: it may be another sale
 * of the same goods, so the supplier settles it in Bling instead of the job adopting or issuing.
 */
function matchOf(
  input: HandIssuedNoteSearchInput,
  named: boolean,
  id: number,
  invoice: BlingInvoice,
): MatchedNote | null {
  if (!isNoteOfOrder(input.work, invoice)) {
    return null;
  }
  if (named) {
    return { id, invoice, uncertain: false };
  }
  return input.buyerNameKnown ? null : { id, invoice, uncertain: true };
}

async function matchesOnPage(
  input: HandIssuedNoteSearchInput,
  page: readonly { id: number; recipientName: string | null }[],
): Promise<MatchedNote[]> {
  const names = new Set(input.names.map(comparableName).filter((name) => name !== ""));
  const matches: MatchedNote[] = [];
  for (const listed of page) {
    const named = listed.recipientName !== null && names.has(comparableName(listed.recipientName));
    if (named || !input.buyerNameKnown) {
      const invoice = await input.client.getInvoice(listed.id);
      const match = matchOf(input, named, listed.id, invoice);
      const taken =
        match !== null &&
        (await isErpInvoiceTakenByAnotherNote(input.database, {
          supplierId: input.work.supplierId,
          erpInvoiceId: listed.id,
          exceptInvoiceId: input.work.id,
        }));
      if (match !== null && !taken) {
        matches.push(match);
      }
    }
  }
  return matches;
}

export interface HandIssuedNoteSearchInput {
  readonly database: Database;
  readonly client: Pick<BlingClient, "listOutgoingInvoicesSince" | "getInvoice">;
  readonly work: ShipmentInvoiceWork;
  /** Whom a note issued by hand may name: the buyer (as on the order and the label) or the reseller. */
  readonly names: readonly string[];
  /**
   * False when the sales channel hid the buyer's name (Shopee shops of CPF sellers): the supplier
   * issued from the label, so a note to any name may be this order's.
   */
  readonly buyerNameKnown: boolean;
}

/**
 * Looks in the supplier's Bling, among the outgoing notes issued since the day of the order, for
 * one of this order that names the buyer or the reseller, even without the order number. When the
 * buyer's name is hidden it looks at every note instead, by products and total.
 */
export async function searchNoteIssuedByHand(
  input: HandIssuedNoteSearchInput,
): Promise<HandIssuedNoteSearch> {
  const since = `${brazilDay(input.work.orderedAt)} 00:00:00`;
  const pages = input.buyerNameKnown
    ? MAX_HAND_ISSUED_SEARCH_PAGES
    : MAX_UNNAMED_NOTES_CHECKED / BLING_INVOICE_PAGE_SIZE;
  const matches: MatchedNote[] = [];
  for (let page = 1; page <= pages; page += 1) {
    const notes = await input.client.listOutgoingInvoicesSince(since, page);
    matches.push(...(await matchesOnPage(input, notes)));
    if (notes.length < BLING_INVOICE_PAGE_SIZE) {
      return decide(matches);
    }
  }
  return { kind: "unsure" };
}
