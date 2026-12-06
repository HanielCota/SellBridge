import type { ListingFamilyRef, ListingOverviewRow } from "@sellbridge/database/repositories";

/** A card of the Publicações page: a plain listing, or every colour of one grouped ad. */
export type ListingCardEntry =
  | { kind: "single"; row: ListingOverviewRow }
  | { kind: "group"; family: ListingFamilyRef; rows: ListingOverviewRow[] };

/**
 * Puts the variations of one grouped ad on one card, in the page's order. A group with a single
 * listing on the page stays an ordinary card.
 */
export function listingCardEntries(rows: readonly ListingOverviewRow[]): ListingCardEntry[] {
  const groups = new Map<string, ListingOverviewRow[]>();
  for (const row of rows) {
    const key = row.family?.id ?? row.listingId;
    const members = groups.get(key);
    if (members === undefined) {
      groups.set(key, [row]);
      continue;
    }
    members.push(row);
  }
  const entries: ListingCardEntry[] = [];
  for (const members of groups.values()) {
    const [first] = members;
    if (first === undefined) {
      continue;
    }
    if (first.family === null || members.length === 1) {
      entries.push({ kind: "single", row: first });
      continue;
    }
    entries.push({ kind: "group", family: first.family, rows: members });
  }
  return entries;
}

/** "Preta", "Preta · M", or the title when the listing names no colour or size. */
export function variantName(row: ListingOverviewRow): string {
  const parts = [row.variantColor, row.variantSize].filter(
    (part): part is string => part !== null && part.trim() !== "",
  );
  if (parts.length === 0) {
    return row.title;
  }
  return parts.join(" · ");
}

/** The stores the group is sent to, each named once: "Loja A e Loja B". */
export function storeNamesOf(rows: readonly ListingOverviewRow[]): string {
  const names = [...new Set(rows.flatMap((row) => row.stores.map((store) => store.storeName)))];
  const last = names.at(-1);
  if (names.length <= 1 || last === undefined) {
    return last ?? "";
  }
  return `${names.slice(0, -1).join(", ")} e ${last}`;
}

/**
 * What the whole-ad button does: pause while any colour sells somewhere, resume when every
 * colour is paused, nothing while none is live nor paused (publishing, or refused).
 */
export function groupRunAction(rows: readonly ListingOverviewRow[]): "pause" | "resume" | null {
  const statuses = rows.flatMap((row) => row.stores.map((store) => store.status));
  if (statuses.includes("published")) {
    return "pause";
  }
  if (statuses.includes("paused")) {
    return "resume";
  }
  return null;
}
