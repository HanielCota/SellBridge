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

/** What the search found in the supplier's Bling for an order whose note it may have issued. */
export type HandIssuedNoteSearch =
  | { readonly kind: "none" }
  | { readonly kind: "standing"; readonly invoiceId: number; readonly invoice: BlingInvoice }
  | { readonly kind: "several_standing" }
  | { readonly kind: "unsent" }
  | { readonly kind: "too_many_notes" };

interface MatchedNote {
  readonly id: number;
  readonly invoice: BlingInvoice;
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
  const outcomes = matches.map((match) => ({
    ...match,
    outcome: blingInvoiceOutcome(match.invoice.situacao),
  }));
  const standing = outcomes.filter(
    (match) => match.outcome === "authorized" || match.outcome === "waiting",
  );
  if (standing.length > 1) {
    return { kind: "several_standing" };
  }
  const [only] = standing;
  if (only !== undefined) {
    return { kind: "standing", invoiceId: only.id, invoice: only.invoice };
  }
  const unsent = outcomes.some(
    (match) => match.outcome === "editable" || match.outcome === "refused",
  );
  return unsent ? { kind: "unsent" } : { kind: "none" };
}

async function matchesOnPage(
  input: HandIssuedNoteSearchInput,
  page: readonly { id: number; recipientName: string | null }[],
): Promise<MatchedNote[]> {
  const names = new Set(input.names.map(comparableName).filter((name) => name !== ""));
  const matches: MatchedNote[] = [];
  for (const listed of page) {
    const named = listed.recipientName !== null && names.has(comparableName(listed.recipientName));
    if (named) {
      const invoice = await input.client.getInvoice(listed.id);
      const taken = await isErpInvoiceTakenByAnotherNote(input.database, {
        supplierId: input.work.supplierId,
        erpInvoiceId: listed.id,
        exceptInvoiceId: input.work.id,
      });
      if (!taken && isNoteOfOrder(input.work, invoice)) {
        matches.push({ id: listed.id, invoice });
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
}

/**
 * Looks in the supplier's Bling, among the outgoing notes issued since the day of the order, for
 * one of this order that names the buyer or the reseller, even without the order number.
 */
export async function searchNoteIssuedByHand(
  input: HandIssuedNoteSearchInput,
): Promise<HandIssuedNoteSearch> {
  const since = `${brazilDay(input.work.orderedAt)} 00:00:00`;
  const matches: MatchedNote[] = [];
  for (let page = 1; page <= MAX_HAND_ISSUED_SEARCH_PAGES; page += 1) {
    const notes = await input.client.listOutgoingInvoicesSince(since, page);
    matches.push(...(await matchesOnPage(input, notes)));
    if (notes.length < BLING_INVOICE_PAGE_SIZE) {
      return decide(matches);
    }
  }
  return { kind: "too_many_notes" };
}
