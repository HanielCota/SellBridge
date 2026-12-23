import {
  CheckCircleIcon,
  LetterIcon,
  PenIcon,
  RestartIcon,
  TrashBinTrashIcon,
} from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import type { ListingOverviewRow } from "@sellbridge/database/repositories";
import { formatCents } from "@sellbridge/shared/money";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { ProductStockLine } from "@/components/catalog/product-stock-line";
import { unitsSoldText } from "@/features/catalog/product-heat-text";
import { ProductVisual } from "@/components/catalog/product-visual";
import { SoldOutBadge, SoldOutFooter } from "@/components/catalog/sold-out";
import { SendOwnCoverButton } from "@/components/own-cover/send-own-cover-button";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  hasDisconnectedStore,
  listingHealth,
  listingRunState,
  storeStatusLabel,
} from "@/features/listings/listing-health";
import {
  estimateProfit,
  isThinMargin,
  saleChannelsOf,
  wholeMarginPercent,
} from "@/features/listings/profit";
import { useFeeSchedule } from "@/features/reports/fee-schedule.queries";
import {
  useBulkListingActions,
  useNotifySupplier,
  useResendDescription,
} from "@/features/listings/use-listing-actions";
import { failedListingFix } from "@/features/listings/failed-listing-fix";
import { formatShortDate } from "@/lib/relative-time";
import { ToneStatus } from "@/components/data/tone-status";
import { cn } from "@/lib/utils";
import { EditPriceDialog } from "./edit-price-dialog";
import { EditTitleDialog } from "./edit-title-dialog";
import { needsShopeeAnswers, ShopeeAnswersButton } from "./shopee-answers-dialog";
import { needsShopeeCategory, ShopeeCategoryButton } from "./shopee-category-dialog";
import { DeleteListingsDialog } from "./delete-listings-dialog";
import { FailedNotice } from "./failed-notice";
import { ListingMenu } from "./listing-actions";
import { ListingLinkButton } from "./listing-link-button";
import { RUN_STATE_DOT } from "./run-state-style";
import { SalesSparkline } from "./sales-sparkline";
import { CONTROL_HINTS, TERM_HINTS } from "@/components/icons/action-icons";
import { Hint, HintedText } from "@/components/ui/hint";

/** Every store and its status, for the tooltip of the status line. */
function storesSummary(row: ListingOverviewRow): string {
  return row.stores.map((store) => `${store.storeName}: ${storeStatusLabel(store)}`).join("\n");
}

/** Same lines as the catalog card: the price as the headline, cost and margin beneath. */
export function PriceLines({ row, offSale }: { row: ListingOverviewRow; offSale: boolean }) {
  const schedule = useFeeSchedule();
  const margin = estimateProfit(
    row.priceCents,
    row,
    schedule,
    saleChannelsOf(row.stores),
  )?.marginPercent;
  return (
    <div className="min-w-0 space-y-0.5 tabular-nums">
      <p
        className={cn(
          "text-lg leading-tight font-semibold tracking-tight",
          offSale && "text-muted-foreground line-through decoration-destructive",
        )}
      >
        {formatCents(row.priceCents)}
      </p>
      <p className="text-sm text-muted-foreground">
        custo {formatCents(row.costCents)}
        {margin === undefined ? null : (
          <>
            {" · "}
            <Hint label="Estimativa com o custo do fornecedor, as taxas e o frete do marketplace">
              <span className={cn(isThinMargin(margin) && "text-amber-700 dark:text-amber-500")}>
                margem {wholeMarginPercent(margin)}%
              </span>
            </Hint>
          </>
        )}
      </p>
    </div>
  );
}

/** What publishing adds to the catalog card: how the product sold in the last 30 days. */
export function SalesTrend({ row }: { row: ListingOverviewRow }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <HintedText
        label={TERM_HINTS.unitsSold}
        className="text-xs text-muted-foreground tabular-nums"
      >
        {unitsSoldText(row.unitsSold)}
      </HintedText>
      <SalesSparkline dailySales={row.dailySales} muted={row.stock <= 0} />
    </div>
  );
}

// Two cards side by side on a phone leave about 130px: the label may wrap and the icon gives way.
const NARROW_CARD_BUTTON = "h-auto min-h-9 whitespace-normal max-sm:px-2";
const NARROW_CARD_ICON = "max-sm:hidden";
// Inside the refusal block the buttons sit on its pink: a card-colored face keeps them readable.
const NOTICE_BUTTON =
  "w-full sm:w-auto sm:min-h-8 sm:h-8 bg-card shadow-xs hover:bg-card/80 dark:bg-card dark:hover:bg-card/80";

function RetryButton({
  listingId,
  className,
  label = "Tentar de novo",
}: {
  listingId: string;
  className?: string;
  label?: string;
}) {
  const { retry } = useBulkListingActions();
  return (
    <Button
      type="button"
      variant="destructive"
      size="sm"
      className={cn(NARROW_CARD_BUTTON, className)}
      disabled={retry.isPending}
      onClick={() => retry.mutate([listingId])}
    >
      <Icon
        icon={RestartIcon}
        weight="bold"
        className={cn(
          NARROW_CARD_ICON,
          retry.isPending && "animate-spin motion-reduce:animate-none",
        )}
        aria-hidden="true"
      />
      {label}
    </Button>
  );
}

/** Opens the same confirmation as "Excluir publicação" in the card menu. */
function DeletePublicationButton({
  row,
  className,
}: {
  row: ListingOverviewRow;
  className?: string;
}) {
  const [isDeleting, setIsDeleting] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="destructive"
        size="sm"
        className={cn(NARROW_CARD_BUTTON, className)}
        onClick={() => setIsDeleting(true)}
      >
        <Icon
          icon={TrashBinTrashIcon}
          weight="bold"
          className={NARROW_CARD_ICON}
          aria-hidden="true"
        />
        Excluir publicação
      </Button>
      <DeleteListingsDialog open={isDeleting} onOpenChange={setIsDeleting} listings={[row]} />
    </>
  );
}

function NotifySupplierButton({ listingId, className }: { listingId: string; className?: string }) {
  const notify = useNotifySupplier();
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className={cn(NARROW_CARD_BUTTON, "w-full", className)}
      disabled={notify.isPending}
      onClick={() => notify.mutate(listingId)}
    >
      <Icon icon={LetterIcon} weight="bold" className={NARROW_CARD_ICON} aria-hidden="true" />
      {notify.isPending ? "Avisando..." : "Avisar o fornecedor"}
    </Button>
  );
}

function SupplierNotified({ notifiedAt }: { notifiedAt: Date }) {
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <Icon
        icon={CheckCircleIcon}
        className="size-4 shrink-0 text-emerald-600"
        aria-hidden="true"
      />
      Fornecedor avisado em {formatShortDate(notifiedAt)}
    </p>
  );
}

/**
 * The retry, plus what fixes the refusal: telling the supplier when its data is missing, or
 * "Corrigir título" when the title was refused. A Shopee question nothing answered gets
 * "Completar e publicar", and a product Shopee found no category for gets "Escolher categoria";
 * both publish again themselves.
 */
function FailedActions({
  row,
  onEditTitle,
  inNotice = false,
}: {
  row: ListingOverviewRow;
  onEditTitle: () => void;
  inNotice?: boolean;
}) {
  const noticeButton = inNotice ? NOTICE_BUTTON : "";
  if (needsShopeeCategory(row)) {
    return <ShopeeCategoryButton listing={row} className={cn(NARROW_CARD_BUTTON, noticeButton)} />;
  }
  if (needsShopeeAnswers(row)) {
    return <ShopeeAnswersButton listing={row} className={cn(NARROW_CARD_BUTTON, noticeButton)} />;
  }
  const fix = failedListingFix(row);
  if (fix.kind === "closed") {
    return null;
  }
  if (fix.kind === "delete") {
    return <DeletePublicationButton row={row} className={noticeButton} />;
  }
  if (fix.kind === "retry") {
    return <RetryButton listingId={row.listingId} className={noticeButton} />;
  }
  if (fix.kind === "cover") {
    return <WaitingCoverActions row={row} className={noticeButton} />;
  }
  if (fix.kind === "supplier" || fix.kind === "supplier_notified") {
    return (
      <div className="grid w-full grid-cols-1 gap-2">
        {fix.kind === "supplier" ? (
          <NotifySupplierButton listingId={row.listingId} className={noticeButton} />
        ) : (
          <SupplierNotified notifiedAt={fix.notifiedAt} />
        )}
        <RetryButton listingId={row.listingId} className={cn("w-full", noticeButton)} />
      </div>
    );
  }
  // A card is too narrow for both side by side: stack them on the notice's edges.
  return (
    <div className="grid w-full grid-cols-1 gap-2">
      <RetryButton listingId={row.listingId} className={cn("w-full", noticeButton)} />
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={cn(NARROW_CARD_BUTTON, "w-full", noticeButton)}
        onClick={onEditTitle}
      >
        <Icon icon={PenIcon} weight="bold" className={NARROW_CARD_ICON} aria-hidden="true" />
        Corrigir título
      </Button>
    </div>
  );
}

/** The two ways out of "Esperando a capa": the AI again, or a photo of hers. */
function WaitingCoverActions({ row, className }: { row: ListingOverviewRow; className: string }) {
  return (
    <div className="grid w-full grid-cols-1 gap-2">
      <RetryButton
        listingId={row.listingId}
        className={cn("w-full", className)}
        label="Gerar com a IA"
      />
      <SendOwnCoverButton
        listingId={row.listingId}
        productId={row.productId}
        className={cn(NARROW_CARD_BUTTON, "w-full", className)}
      />
    </div>
  );
}

/** The first live store whose description did not go through, or null when all have one. */
function missingDescription(row: ListingOverviewRow): string | null {
  const store = row.stores.find(
    (candidate) => candidate.descriptionError !== null && candidate.status !== "error",
  );
  return store?.descriptionError ?? null;
}

function ResendDescriptionButton({ listingId }: { listingId: string }) {
  const resend = useResendDescription();
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-label="Reenviar descrição"
      className="max-sm:w-full"
      disabled={resend.isPending}
      onClick={() => resend.mutate(listingId)}
    >
      <Icon
        icon={RestartIcon}
        weight="bold"
        className={cn(resend.isPending && "animate-spin motion-reduce:animate-none")}
        aria-hidden="true"
      />
      {/* Two cards side by side on a phone leave no room for the long label. */}
      <span className="sm:hidden">Reenviar</span>
      <span className="max-sm:hidden">Reenviar descrição</span>
    </Button>
  );
}

/**
 * The listing is live, but the marketplace did not take its description: an attention line (the
 * listing still sells), the marketplace's reason and the resend (13.b).
 */
function MissingDescription({ row }: { row: ListingOverviewRow }) {
  const reason = missingDescription(row);
  if (reason === null) {
    return null;
  }
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <ToneStatus tone="warning" label="Descrição não enviada" />
        <ResendDescriptionButton listingId={row.listingId} />
      </div>
      <p className="text-xs wrap-anywhere text-muted-foreground">{reason}</p>
    </div>
  );
}

/** The catalog's footer, with the publishing status where the catalog has "Publicar". */
export function StatusFooter({
  row,
  onEditTitle,
}: {
  row: ListingOverviewRow;
  onEditTitle: () => void;
}) {
  const health = listingHealth(row);
  const state = listingRunState(row);
  // A pause only alarms when it needs the reseller: a price that no longer pays.
  const losesMoney = row.stores.some(({ pauseReason }) => pauseReason === "price_below_floor");
  const calmReason = (health.tone === "paused" && !losesMoney) || health.tone === "busy";
  if (health.tone === "error" && health.reason !== null) {
    const isClosed = failedListingFix(row).kind === "closed";
    return (
      <div className="space-y-2 border-t border-border pt-3">
        <FailedNotice label={health.label} reason={health.reason}>
          {isClosed ? undefined : <FailedActions row={row} onEditTitle={onEditTitle} inNotice />}
        </FailedNotice>
        <MissingDescription row={row} />
      </div>
    );
  }
  return (
    <div className="space-y-2 border-t border-border pt-3">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <p
          className={cn(
            "flex min-w-0 items-center gap-2 text-xs",
            state === "off" ? "text-destructive" : "text-muted-foreground",
          )}
          title={storesSummary(row)}
        >
          <span
            aria-hidden="true"
            className={cn("size-1.5 shrink-0 rounded-full", RUN_STATE_DOT[state])}
          />
          <span className="truncate">{health.label}</span>
        </p>
        {health.tone === "error" ? <FailedActions row={row} onEditTitle={onEditTitle} /> : null}
        {/* Out of stock is already the status line; the badge would only repeat it. */}
        {health.tone !== "error" && row.stock > 0 ? <ProductStockLine stock={row.stock} /> : null}
      </div>
      {health.reason ? (
        <p
          className={cn(
            "text-xs wrap-anywhere",
            calmReason ? "text-muted-foreground" : "text-destructive",
          )}
        >
          {health.reason}
        </p>
      ) : null}
      <MissingDescription row={row} />
    </div>
  );
}

/**
 * Why nothing sells, in place of the status line. When the price no longer pays the cost (and
 * the fees), the price editor is the fix, so it sits under the reason instead of only in the menu.
 */
function StoppedFooter({
  row,
  onAdjustPrice,
}: {
  row: ListingOverviewRow;
  onAdjustPrice: () => void;
}) {
  const health = listingHealth(row);
  if (row.unavailable === null && hasDisconnectedStore(row)) {
    return (
      <SoldOutFooter
        label={health.label}
        detail={health.reason}
        action={
          <Button asChild variant="outline" size="sm">
            <Link to="/lojas">Reconectar loja</Link>
          </Button>
        }
        tinted={false}
      />
    );
  }
  const losesMoney =
    row.unavailable === "cost_above_price" ||
    row.stores.some(({ pauseReason }) => pauseReason === "price_below_floor");
  const adjustPrice = losesMoney ? (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="bg-background"
      onClick={onAdjustPrice}
    >
      Ajustar preço
    </Button>
  ) : null;
  return (
    <SoldOutFooter
      label={health.label}
      detail={health.reason}
      action={adjustPrice}
      tinted={false}
    />
  );
}

const STATUS_SLOT_CLASS = "flex min-h-[3.5625rem] flex-col *:flex-1";

/** Supplier, title, prices and sales, with the store status unless the sold-out footer replaces it. */
function ListingCardBody({
  row,
  soldOut,
  stoppedFooter,
  onEditTitle,
}: {
  row: ListingOverviewRow;
  soldOut: boolean;
  /** Replaces the store status, in its place, so the button sits level with the other cards. */
  stoppedFooter: React.ReactNode;
  onEditTitle: () => void;
}) {
  return (
    <div className="flex flex-1 flex-col gap-3 p-4">
      <div className="space-y-1">
        <p
          className="truncate text-xs text-muted-foreground"
          title={row.catalogKind === "seller" ? undefined : row.supplierName}
        >
          {row.catalogKind === "seller" ? "Seu produto" : row.supplierName}
        </p>
        <h2
          className={cn(
            "line-clamp-2 text-sm font-medium wrap-anywhere",
            soldOut && "text-muted-foreground",
          )}
        >
          {row.title}
        </h2>
      </div>
      <div className="mt-auto space-y-3">
        {/* Beside the price, not above the title, so the cards of a row keep their lines level. */}
        <div className="relative">
          <PriceLines row={row} offSale={soldOut} />
          {row.stock <= 0 ? (
            <div className="absolute top-0 right-0">
              <SoldOutBadge />
            </div>
          ) : null}
        </div>
        <SalesTrend row={row} />
      </div>
      {/* The store status and the sold-out band share one minimum height, so the prices and the
          button of every card in a row stay level whichever of the two a card shows. */}
      {stoppedFooter === null ? (
        <div className={STATUS_SLOT_CLASS}>
          <StatusFooter row={row} onEditTitle={onEditTitle} />
        </div>
      ) : (
        <div className={STATUS_SLOT_CLASS}>{stoppedFooter}</div>
      )}
      <ListingLinkButton row={row} />
    </div>
  );
}

/**
 * The catalog's product card, reused for a product already published: same photo, title and
 * price, plus its recent sales, where it is live and the actions that only exist after publishing.
 */
export function ListingCard({
  row,
  selected,
  onSelectedChange,
}: {
  row: ListingOverviewRow;
  selected: boolean;
  onSelectedChange: (selected: boolean) => void;
}) {
  const [isEditingPrice, setIsEditingPrice] = useState(false);
  const openPriceEditor = () => setIsEditingPrice(true);
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  // Out of the supplier's stock or catalog: either way nothing sells, only the first is "Esgotado".
  const soldOut = row.stock <= 0 || row.unavailable !== null;
  // A store error outranks the stock: it keeps its own line and the retry button.
  const health = listingHealth(row);
  const showsSoldOutFooter = health.tone === "attention";

  /** The whole card toggles selection; its own controls (checkbox, menu, retry) keep their behavior. */
  function handleCardClick(event: React.MouseEvent<HTMLElement>) {
    if (!(event.target instanceof Element)) return;
    // Clicks in the portaled menu and price dialog bubble here through React; they are not the card.
    if (!event.currentTarget.contains(event.target)) return;
    if (event.target.closest("a, button, input, label, [role='menuitem']")) return;
    onSelectedChange(!selected);
  }

  return (
    // Pointer shortcut only; the checkbox stays the keyboard and screen-reader control.
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <article
      aria-label={row.title}
      onClick={handleCardClick}
      className={cn(
        "group surface-card flex w-full cursor-pointer flex-col overflow-hidden rounded-3xl bg-card",
        selected && "ring-2 ring-brand-mark",
      )}
    >
      <ProductVisual
        imageUrl={row.imageUrl}
        title={row.title}
        categoryName={row.categoryName}
        soldOut={soldOut}
        className="aspect-[16/10]"
      />
      <Hint label={CONTROL_HINTS.selectListings} openOnTap={false}>
        <Checkbox
          aria-label={`Selecionar ${row.title}`}
          checked={selected}
          onCheckedChange={(checked) => onSelectedChange(checked === true)}
          className="absolute top-3 left-3 size-5 bg-background"
        />
      </Hint>
      <ListingMenu row={row} onEditPrice={openPriceEditor} />
      <ListingCardBody
        row={row}
        soldOut={soldOut}
        stoppedFooter={
          showsSoldOutFooter ? <StoppedFooter row={row} onAdjustPrice={openPriceEditor} /> : null
        }
        onEditTitle={() => setIsEditingTitle(true)}
      />
      <EditPriceDialog open={isEditingPrice} onOpenChange={setIsEditingPrice} listing={row} />
      <EditTitleDialog open={isEditingTitle} onOpenChange={setIsEditingTitle} listing={row} />
    </article>
  );
}
