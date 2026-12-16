import type { ListingFamilyRef, ListingOverviewRow } from "@sellbridge/database/repositories";
import { formatCents } from "@sellbridge/shared/money";
import { useState } from "react";
import { ProductVisual } from "@/components/catalog/product-visual";
import { Icon } from "@/components/icons/icon";
import { TrashBinTrashIcon } from "@/components/icons/solar";
import { Hint } from "@/components/ui/hint";
import { CONTROL_HINTS } from "@/components/icons/action-icons";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { isBeingDeleted, listingHealth } from "@/features/listings/listing-health";
import { groupRunAction, storeNamesOf, variantName } from "@/features/listings/listing-groups";
import { useBulkListingActions } from "@/features/listings/use-listing-actions";
import { cn } from "@/lib/utils";
import { DeleteListingsDialog } from "./delete-listings-dialog";
import { EditPriceDialog } from "./edit-price-dialog";
import { EditTitleDialog } from "./edit-title-dialog";
import { ListingMenu } from "./listing-actions";
import { ListingLinkButton } from "./listing-link-button";
import { SalesTrend, StatusFooter } from "./listing-card";

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** "R$ 89,90", or "R$ 79,90 a R$ 89,90" when the colours sell at different prices. */
function priceText(rows: readonly ListingOverviewRow[]): string {
  const prices = rows.map((row) => row.priceCents);
  const lowest = Math.min(...prices);
  const highest = Math.max(...prices);
  if (lowest === highest) {
    return formatCents(lowest);
  }
  return `${formatCents(lowest)} a ${formatCents(highest)}`;
}

/** The whole group's sales: the colours' units and daily series added up. */
function groupSales(rows: readonly ListingOverviewRow[]): ListingOverviewRow {
  const [first, ...rest] = rows;
  if (first === undefined) {
    throw new Error("A grouped listing card needs at least one listing");
  }
  const dailySales = first.dailySales.map(
    (units, day) => units + rest.reduce((total, row) => total + (row.dailySales[day] ?? 0), 0),
  );
  const stock = rows.reduce((total, row) => total + Math.max(row.stock, 0), 0);
  return {
    ...first,
    dailySales,
    unitsSold: rows.reduce((total, row) => total + row.unitsSold, 0),
    stock,
  };
}

/** One colour: its photo, name and stock, its own menu, and what went wrong with it if anything. */
function VariantRow({ row }: { row: ListingOverviewRow }) {
  const [isEditingPrice, setIsEditingPrice] = useState(false);
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const name = variantName(row);
  const failed = listingHealth(row).tone === "error";
  const deletionRefused = row.stores.some((store) => store.removalError !== null);
  return (
    <li className="space-y-2 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <ProductVisual
          imageUrl={row.imageUrl}
          title={name}
          categoryName={row.categoryName}
          soldOut={row.stock <= 0}
          compact
          // Two cards a row on a phone: the card photo above stands in for the colour thumbnails.
          className="hidden size-10 shrink-0 rounded-lg sm:flex"
        />
        <div className="min-w-0 flex-1 basis-20">
          <p className="truncate text-sm font-medium">{name}</p>
          <p className="text-xs text-muted-foreground tabular-nums">
            {row.stock > 0 ? `${row.stock} em estoque` : "Sem estoque"}
          </p>
        </div>
        <div className="ml-auto">
          <ListingMenu row={row} name={name} inline onEditPrice={() => setIsEditingPrice(true)} />
        </div>
      </div>
      {failed || deletionRefused ? (
        <StatusFooter row={row} onEditTitle={() => setIsEditingTitle(true)} />
      ) : null}
      <EditPriceDialog open={isEditingPrice} onOpenChange={setIsEditingPrice} listing={row} />
      <EditTitleDialog open={isEditingTitle} onOpenChange={setIsEditingTitle} listing={row} />
    </li>
  );
}

/**
 * Pausing or resuming every colour at once, after the consequence in words: which colours and
 * stores stop selling, and that resuming brings them back.
 */
function GroupRunButton({ rows }: { rows: readonly ListingOverviewRow[] }) {
  const [open, setOpen] = useState(false);
  const { pause } = useBulkListingActions(() => setOpen(false));
  const action = groupRunAction(rows);
  if (action === null) {
    return null;
  }
  const pausing = action === "pause";
  const colours = plural(rows.length, "cor", "cores");
  const names = rows.map(variantName).join(", ");
  const stores = storeNamesOf(rows);
  const confirmLabel = pausing ? `Pausar as ${colours}` : `Reativar as ${colours}`;
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-auto min-h-11 w-full py-2 whitespace-normal sm:min-h-9"
        onClick={() => setOpen(true)}
      >
        {pausing ? "Pausar o anúncio todo" : "Reativar o anúncio todo"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {pausing ? "Pausar o anúncio todo?" : "Reativar o anúncio todo?"}
            </DialogTitle>
            <DialogDescription>
              {pausing
                ? `As ${colours} (${names}) param de vender em ${stores}. O anúncio continua lá, sem estoque, e volta a vender quando você reativar.`
                : `As ${colours} (${names}) voltam a vender em ${stores}, com o estoque do fornecedor.`}
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Os pedidos que já chegaram continuam na aba de Pedidos.
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button
              type="button"
              disabled={pause.isPending}
              onClick={() =>
                pause.mutate({ listingIds: rows.map((row) => row.listingId), paused: pausing })
              }
            >
              {pause.isPending ? (pausing ? "Pausando…" : "Reativando…") : confirmLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * Deleting the whole ad: a Shopee item holds every colour, so the colours go together. To stop a
 * single colour, its own menu pauses it.
 */
function GroupDeleteButton({ rows }: { rows: readonly ListingOverviewRow[] }) {
  const [open, setOpen] = useState(false);
  if (rows.some(isBeingDeleted)) {
    return null;
  }
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-auto min-h-11 w-full py-2 whitespace-normal text-destructive hover:bg-destructive/10 hover:text-destructive sm:min-h-9"
        onClick={() => setOpen(true)}
      >
        <Icon icon={TrashBinTrashIcon} aria-hidden="true" />
        Excluir o anúncio todo
      </Button>
      <DeleteListingsDialog open={open} onOpenChange={setOpen} listings={rows} />
    </>
  );
}

/** Who sells it, the ad's name and its price. */
function GroupHeading({
  family,
  rows,
}: {
  family: ListingFamilyRef;
  rows: readonly ListingOverviewRow[];
}) {
  const [first] = rows;
  if (first === undefined) {
    return null;
  }
  return (
    <div className="space-y-1">
      <p className="truncate text-xs text-muted-foreground">
        {first.catalogKind === "seller" ? "Seu produto" : first.supplierName}
      </p>
      <h2 className="line-clamp-2 text-sm font-medium wrap-anywhere">{family.name}</h2>
      <p className="text-lg leading-tight font-semibold tracking-tight tabular-nums">
        {priceText(rows)}
      </p>
    </div>
  );
}

function GroupFooterActions({
  rows,
  first,
}: {
  rows: readonly ListingOverviewRow[];
  first: ListingOverviewRow;
}) {
  return (
    <>
      <GroupRunButton rows={rows} />
      <ListingLinkButton row={first} />
      <GroupDeleteButton rows={rows} />
    </>
  );
}

/**
 * A publication sold as one ad with colour variations: one card with the ad's name, every colour
 * with its stock and own menu, and the pause or resume of the whole ad.
 */
export function GroupedListingCard({
  family,
  rows,
  selected,
  onSelectedChange,
}: {
  family: ListingFamilyRef;
  rows: readonly ListingOverviewRow[];
  selected: boolean;
  onSelectedChange: (selected: boolean) => void;
}) {
  const [first] = rows;
  if (first === undefined) {
    return null;
  }
  const allSoldOut = rows.every((row) => row.stock <= 0 || row.unavailable !== null);
  return (
    <article
      aria-label={family.name}
      className={cn(
        "group surface-card relative flex w-full flex-col overflow-hidden rounded-3xl bg-card",
        selected && "ring-2 ring-brand-mark",
      )}
    >
      <ProductVisual
        imageUrl={first.imageUrl}
        title={family.name}
        categoryName={first.categoryName}
        soldOut={allSoldOut}
        className="aspect-[16/10]"
      />
      <Hint label={CONTROL_HINTS.selectListings} openOnTap={false}>
        <Checkbox
          aria-label={`Selecionar ${family.name} (${plural(rows.length, "cor", "cores")})`}
          checked={selected}
          onCheckedChange={(checked) => onSelectedChange(checked === true)}
          className="absolute top-3 left-3 size-5 bg-background"
        />
      </Hint>
      <span className="absolute top-3 right-3 inline-flex h-8 items-center rounded-lg bg-background px-2.5 text-xs font-medium">
        <span className="hidden sm:inline">Um anúncio ·&nbsp;</span>
        {plural(rows.length, "cor", "cores")}
      </span>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <GroupHeading family={family} rows={rows} />
        <ul
          aria-label={`Cores de ${family.name}`}
          className="divide-y divide-border border-y border-border"
        >
          {rows.map((row) => (
            <VariantRow key={row.listingId} row={row} />
          ))}
        </ul>
        <SalesTrend row={groupSales(rows)} />
        <GroupFooterActions rows={rows} first={first} />
      </div>
    </article>
  );
}
