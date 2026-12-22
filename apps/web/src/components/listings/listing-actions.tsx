import {
  ArrowRightUpIcon,
  ChatRoundDotsIcon,
  ForbiddenCircleIcon,
  MenuDotsIcon,
  PauseIcon,
  PlayIcon,
  RestartIcon,
  ShopIcon,
  TagIcon,
  TrashBinTrashIcon,
} from "@/components/icons/solar";
import { Icon, type IconData } from "@/components/icons/icon";
import type { ListingOverviewRow } from "@sellbridge/database/repositories";
import { LISTING_STATUS_LABELS } from "@sellbridge/shared/schemas";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { MarketplaceMark } from "@/components/stores/marketplace-mark";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  failedListingFix,
  hasSecondaryRetry,
  stoppedReasonText,
} from "@/features/listings/failed-listing-fix";
import {
  COVER_WAITING_LABEL,
  isBeingDeleted,
  listingHealth,
  listingNamedState,
  listingRunState,
  type ListingNamedState,
  type ListingRunState,
} from "@/features/listings/listing-health";
import { useBulkListingActions } from "@/features/listings/use-listing-actions";
import { supportTicketSearch } from "@/features/support/talk-to-support";
import { CONTROL_HINTS } from "@/components/icons/action-icons";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";
import {
  RUN_STATE_DOT,
  RUN_STATE_LABEL,
  RUN_STATE_TEXT,
  RUN_STATE_TINT,
  STORE_STATUS_DOT,
} from "./run-state-style";
import { DeleteListingsDialog } from "./delete-listings-dialog";

type ListingStore = ListingOverviewRow["stores"][number];

/** Actions read in full white with solid icons, so they stand apart from the store list. */
const ACTION_ITEM = "text-foreground *:[svg]:text-foreground";

function ActionItem({
  icon,
  label,
  iconClassName,
  trailing,
  disabled = false,
  keepOpen = false,
  onSelect,
}: {
  icon: IconData;
  label: string;
  /** Recolors the icon, e.g. with the listing's state. */
  iconClassName?: string;
  trailing?: ReactNode;
  disabled?: boolean;
  /** Leaves the menu open after acting, so the result shows in place. */
  keepOpen?: boolean;
  onSelect: () => void;
}) {
  return (
    <DropdownMenuItem
      className={cn(ACTION_ITEM, iconClassName)}
      disabled={disabled}
      onSelect={(event) => {
        if (keepOpen) {
          event.preventDefault();
        }
        onSelect();
      }}
    >
      <Icon icon={icon} aria-hidden="true" />
      {label}
      {trailing}
    </DropdownMenuItem>
  );
}

function EditPriceItem({ onEditPrice }: { onEditPrice: () => void }) {
  return <ActionItem icon={TagIcon} label="Editar preço" onSelect={onEditPrice} />;
}

/**
 * "Excluir publicação", whatever its state. Hidden while it is being deleted, and on one colour of
 * a grouped ad: a colour is paused instead, and the whole ad is deleted from its card.
 */
function DeleteItem({ row, onDelete }: { row: ListingOverviewRow; onDelete: () => void }) {
  if (isBeingDeleted(row)) {
    return null;
  }
  return (
    <ActionItem
      icon={TrashBinTrashIcon}
      label="Excluir publicação"
      iconClassName="*:[svg]:text-destructive"
      onSelect={onDelete}
    />
  );
}

/** The listing's state in its color, so the action beside it reads as "this is what changes". */
function RunStateChip({
  state,
  named = state,
}: {
  state: ListingRunState;
  /** The word shown, when it differs from the color (a listing the catalog stops). */
  named?: ListingNamedState;
}) {
  return (
    <span
      className={cn(
        "ml-auto inline-flex h-5 items-center gap-1.5 rounded-full px-2 text-xs font-medium",
        RUN_STATE_TEXT[state],
        RUN_STATE_TINT[state],
      )}
    >
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", RUN_STATE_DOT[state])} />
      {RUN_STATE_LABEL[named]}
    </span>
  );
}

/** Kept off by a problem: nothing to toggle, so the item explains instead of acting. */
function UnavailableItem({ named }: { named: ListingNamedState }) {
  return (
    <DropdownMenuItem
      disabled
      className="text-muted-foreground data-disabled:opacity-100 *:[svg]:text-destructive"
    >
      <Icon icon={ForbiddenCircleIcon} aria-hidden="true" />
      Não dá para reativar
      <RunStateChip state="off" named={named} />
    </DropdownMenuItem>
  );
}

/**
 * Pause or resume, colored by where the listing is now: a green pause while it runs, an amber
 * play while paused. Blocked listings say why they cannot be switched on.
 */
function RunStateItem({ row }: { row: ListingOverviewRow }) {
  const { pause } = useBulkListingActions();
  const state = listingRunState(row);
  // A product the supplier keeps off can still be live somewhere (outside the region): it
  // cannot be switched on, but it can be paused.
  const canStillPause =
    row.unavailable !== null && row.stores.some((store) => store.status === "published");
  if (state === "off" && !canStillPause) {
    return <UnavailableItem named={listingNamedState(row)} />;
  }
  if (state === "paused") {
    return (
      <ActionItem
        icon={PlayIcon}
        label="Reativar"
        iconClassName="*:[svg]:text-amber-500"
        trailing={<RunStateChip state="paused" />}
        keepOpen
        onSelect={() => pause.mutate({ listingIds: [row.listingId], paused: false })}
      />
    );
  }
  return (
    <ActionItem
      icon={PauseIcon}
      label="Pausar"
      iconClassName={state === "live" ? "*:[svg]:text-emerald-500" : "*:[svg]:text-sky-500"}
      trailing={<RunStateChip state={state} named={listingNamedState(row)} />}
      disabled={state === "busy"}
      keepOpen
      onSelect={() => pause.mutate({ listingIds: [row.listingId], paused: true })}
    />
  );
}

function StoreRowContent({ store }: { store: ListingStore }) {
  return (
    <>
      <MarketplaceMark marketplace={store.marketplace} className="size-5 rounded-md" />
      <span className="min-w-0 flex-1 truncate">{store.storeName}</span>
      <span className="sr-only">, {LISTING_STATUS_LABELS[store.status]}</span>
      {store.externalUrl ? (
        <Icon
          icon={ArrowRightUpIcon}
          aria-hidden="true"
          className="size-3.5 opacity-0 transition-[opacity,translate] duration-200 group-data-highlighted/dropdown-menu-item:translate-x-0.5 group-data-highlighted/dropdown-menu-item:-translate-y-0.5 group-data-highlighted/dropdown-menu-item:opacity-100 motion-reduce:transition-none"
        />
      ) : null}
      <span
        aria-hidden="true"
        className={cn("size-1.5 shrink-0 rounded-full", STORE_STATUS_DOT[store.status])}
      />
    </>
  );
}

/** Where the product is and how it is doing there; a store with a live ad opens it. */
function StoresSection({ row }: { row: ListingOverviewRow }) {
  if (row.stores.length === 0) {
    return null;
  }
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuLabel className="px-2.5 pt-1.5 pb-1 text-xs font-normal text-muted-foreground">
        Lojas
      </DropdownMenuLabel>
      {row.stores.map((store) =>
        store.externalUrl ? (
          <DropdownMenuItem key={store.id} asChild title="Ver anúncio">
            <a href={store.externalUrl} target="_blank" rel="noreferrer">
              <StoreRowContent store={store} />
            </a>
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem key={store.id} title={LISTING_STATUS_LABELS[store.status]}>
            <StoreRowContent store={store} />
          </DropdownMenuItem>
        ),
      )}
    </>
  );
}

function TalkToSupportItem({ row }: { row: ListingOverviewRow }) {
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem asChild className={ACTION_ITEM}>
        <Link
          to="/suporte/novo"
          search={supportTicketSearch({ kind: "listing", id: row.listingId, name: row.title })}
        >
          <Icon icon={ChatRoundDotsIcon} aria-hidden="true" />
          Falar com o suporte
        </Link>
      </DropdownMenuItem>
      <TalkToSupplierItem row={row} />
    </>
  );
}

/**
 * Opens a conversation with the supplier of the product. Every store of a listing sells that
 * same supplier (one store, one supplier), so the first store is enough to reach them.
 */
function TalkToSupplierItem({ row }: { row: ListingOverviewRow }) {
  const store = row.stores[0];
  if (store === undefined) {
    return null;
  }
  return (
    <DropdownMenuItem asChild className={ACTION_ITEM}>
      <Link to="/suporte/fornecedores/novo" search={{ loja: store.storeConnectionId }}>
        <Icon icon={ShopIcon} aria-hidden="true" />
        Falar com o fornecedor
      </Link>
    </DropdownMenuItem>
  );
}

/**
 * What keeps a refused listing off: the button's word (the waiting cover names itself, any other
 * refusal stays "Não publicado"), the state in full ("Não publicado na Loja X") and its reason.
 */
function stoppedProblem(
  row: ListingOverviewRow,
): { badge: string; label: string; reason: string | null } | null {
  const health = listingHealth(row);
  if (health.tone !== "error") {
    return null;
  }
  const badge =
    health.label === COVER_WAITING_LABEL
      ? COVER_WAITING_LABEL
      : RUN_STATE_LABEL[listingNamedState(row)];
  const reason =
    health.reason === null ? null : stoppedReasonText(health.reason, failedListingFix(row));
  return { badge, label: health.label, reason };
}

/** The hover text of a refused listing's button: its state in full, then why. */
function problemHint(problem: { label: string; reason: string | null }): string {
  if (problem.reason === null) {
    return problem.label;
  }
  return `${problem.label}. ${problem.reason}`;
}

/**
 * The refusal on top of the menu: on a phone, where nothing hovers, tapping the state opens it
 * here. When the card's button is the fix, "Tentar de novo" is the second way out, under it.
 */
function ProblemSection({
  row,
  label,
  reason,
}: {
  row: ListingOverviewRow;
  label: string;
  reason: string;
}) {
  const { retry } = useBulkListingActions();
  return (
    <>
      <div className="space-y-0.5 px-2.5 pt-2 pb-1.5 text-xs text-pretty wrap-anywhere">
        <p className="font-semibold text-foreground">{label}</p>
        <p className="whitespace-pre-line text-muted-foreground">{reason}</p>
      </div>
      {hasSecondaryRetry(failedListingFix(row)) ? (
        <ActionItem
          icon={RestartIcon}
          label="Tentar de novo"
          disabled={retry.isPending}
          onSelect={() => retry.mutate([row.listingId])}
        />
      ) : null}
      <DropdownMenuSeparator />
    </>
  );
}

/** The ··· button's face: the state's dot, its word (or the problem's name) and the dots. */
function StateWords({
  state,
  label,
  problem,
}: {
  state: ListingRunState;
  label: string;
  problem: boolean;
}) {
  return (
    <>
      <span
        aria-hidden="true"
        className={cn("size-2 shrink-0 rounded-full", RUN_STATE_DOT[state])}
      />
      {/* The problem's name reads in the text color: the red dot already marks it. */}
      <span
        aria-hidden="true"
        className={
          problem
            ? "leading-tight text-foreground sm:truncate"
            : cn("truncate", RUN_STATE_TEXT[state])
        }
      >
        {label}
      </span>
      <Icon
        icon={MenuDotsIcon}
        weight="bold"
        className={cn("size-5 shrink-0", problem && "max-sm:hidden")}
        aria-hidden="true"
      />
    </>
  );
}

/**
 * Every action of a listing in one place; the button's dot shows its state without opening it. A
 * refused listing names its problem there instead ("Esperando a capa"), with the reason on hover.
 */
export function ListingMenu({
  row,
  onEditPrice,
  inline = false,
  name = row.title,
}: {
  row: ListingOverviewRow;
  onEditPrice: () => void;
  /** In a row of its own (a colour of a grouped card) instead of on the card's photo. */
  inline?: boolean;
  /** What the button's name calls the listing: the colour on a grouped card. */
  name?: string;
}) {
  const [isDeleting, setIsDeleting] = useState(false);
  const state = listingRunState(row);
  const problem = stoppedProblem(row);
  const stateLabel = problem?.badge ?? RUN_STATE_LABEL[listingNamedState(row)];
  return (
    <DropdownMenu>
      <Hint
        label={problem === null ? CONTROL_HINTS.listingActions : problemHint(problem)}
        openOnTap={false}
      >
        <DropdownMenuTrigger asChild>
          {/* The state reads as a word beside its dot, so it never depends on color alone. */}
          <Button
            variant="ghost"
            size="sm"
            // The name repeats the state word shown on the button, so it matches what is read.
            aria-label={`Ações de ${name}: ${stateLabel}`}
            className={cn(
              inline
                ? "min-h-11 max-w-full sm:min-h-9"
                : // Leaves the checkbox room on a narrow card; a long problem name is cut instead.
                  "absolute top-3 right-3 h-8 max-w-[calc(100%-3.5rem)]",
              // Two cards a row on a phone: the problem's name takes two lines rather than an ellipsis.
              problem !== null &&
                "max-sm:h-auto max-sm:min-h-8 max-sm:py-1 max-sm:text-left max-sm:whitespace-normal",
              "min-w-0 gap-1.5 rounded-lg bg-background pr-2 pl-2.5 text-xs font-medium text-muted-foreground hover:bg-background hover:text-foreground focus-visible:ring-foreground/15 aria-expanded:bg-background",
            )}
          >
            <StateWords state={state} label={stateLabel} problem={problem !== null} />
          </Button>
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="end" className="w-60">
        {problem === null || problem.reason === null ? null : (
          <ProblemSection row={row} label={problem.label} reason={problem.reason} />
        )}
        <EditPriceItem onEditPrice={onEditPrice} />
        <RunStateItem row={row} />
        {inline ? null : <DeleteItem row={row} onDelete={() => setIsDeleting(true)} />}
        <StoresSection row={row} />
        <TalkToSupportItem row={row} />
      </DropdownMenuContent>
      <DeleteListingsDialog open={isDeleting} onOpenChange={setIsDeleting} listings={[row]} />
    </DropdownMenu>
  );
}
