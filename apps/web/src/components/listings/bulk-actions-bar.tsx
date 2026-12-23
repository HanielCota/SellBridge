import {
  CloseIcon,
  PauseIcon,
  PlayIcon,
  RestartIcon,
  TrashBinTrashIcon,
} from "@/components/icons/solar";
import { Icon, type IconData } from "@/components/icons/icon";
import type { ListingOverviewRow } from "@sellbridge/database/repositories";
import { cn } from "@/lib/utils";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { isBeingDeleted } from "@/features/listings/listing-health";
import { useBulkListingActions } from "@/features/listings/use-listing-actions";
import { DeleteListingsDialog } from "./delete-listings-dialog";

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** How many stores of the selection each bulk action would actually touch. */
function countStores(rows: readonly ListingOverviewRow[]) {
  const counts = { total: 0, published: 0, paused: 0, error: 0, closed: 0 };
  for (const store of rows.flatMap((row) => row.stores)) {
    counts.total += 1;
    if (store.closed) {
      counts.closed += 1;
      continue;
    }
    if (store.status === "published" || store.status === "paused" || store.status === "error") {
      counts[store.status] += 1;
    }
  }
  return counts;
}

type StoreCounts = ReturnType<typeof countStores>;

function storesCounted(count: number): string {
  return `em ${plural(count, "loja", "lojas")}`;
}

function productsCounted(count: number): string {
  return plural(count, "produto", "produtos");
}

function ActionButton({
  icon,
  count,
  tone,
  disabled,
  onClick,
  label,
  counted = storesCounted,
}: {
  /** What the count means, for screen readers: "em 3 lojas" by default. */
  counted?: (count: number) => string;
  icon: IconData;
  count: number;
  tone?: "danger";
  disabled: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={disabled}
      onClick={onClick}
      aria-label={`${label} ${counted(count)}`}
      className={cn(
        "pr-1.5",
        tone === "danger" && "text-destructive hover:bg-destructive/10 hover:text-destructive",
      )}
    >
      <Icon icon={icon} aria-hidden />
      {label}
      <span
        aria-hidden="true"
        className={cn(
          "min-w-5 rounded-full px-1.5 text-center text-xs leading-5 tabular-nums",
          tone === "danger" ? "bg-destructive/15" : "bg-foreground/10 text-muted-foreground",
        )}
      >
        {count}
      </span>
    </Button>
  );
}

function BulkActions({
  listingIds,
  stores,
  onDone,
}: {
  listingIds: string[];
  stores: StoreCounts;
  onDone: () => void;
}) {
  const { retry, pause, isPending } = useBulkListingActions(onDone);
  // Pausing updates the rows optimistically; hold the counts from the click so the
  // buttons don't swap (Pausar -> Reativar) while the request is still running.
  const [held, setHeld] = useState<StoreCounts | null>(null);
  const shown = isPending && held !== null ? held : stores;
  function run(action: () => void) {
    setHeld(stores);
    action();
  }
  if (shown.total > 0 && shown.closed === shown.total) {
    return <p className="px-2 text-sm text-muted-foreground">Encerrado</p>;
  }
  if (shown.published + shown.paused + shown.error === 0) {
    return <p className="px-2 text-sm text-muted-foreground">Aguardando publicação</p>;
  }
  return (
    <>
      {shown.published > 0 ? (
        <ActionButton
          icon={PauseIcon}
          count={shown.published}
          disabled={isPending}
          onClick={() => run(() => pause.mutate({ listingIds, paused: true }))}
          label="Pausar"
        />
      ) : null}
      {shown.paused > 0 ? (
        <ActionButton
          icon={PlayIcon}
          count={shown.paused}
          disabled={isPending}
          onClick={() => run(() => pause.mutate({ listingIds, paused: false }))}
          label="Reativar"
        />
      ) : null}
      {shown.error > 0 ? (
        <ActionButton
          icon={RestartIcon}
          count={shown.error}
          tone="danger"
          disabled={isPending}
          onClick={() => run(() => retry.mutate(listingIds))}
          label="Tentar de novo"
        />
      ) : null}
    </>
  );
}

/** "Excluir" the selection, after the dialog that names what leaves and where. */
function BulkDeleteButton({
  rows,
  onDone,
}: {
  rows: readonly ListingOverviewRow[];
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const deletable = rows.filter((row) => !isBeingDeleted(row));
  if (deletable.length === 0) {
    return null;
  }
  return (
    <>
      <ActionButton
        icon={TrashBinTrashIcon}
        count={deletable.length}
        tone="danger"
        disabled={open}
        onClick={() => setOpen(true)}
        label="Excluir"
        counted={productsCounted}
      />
      <DeleteListingsDialog
        allowPartial
        open={open}
        onOpenChange={setOpen}
        listings={deletable}
        onDeleted={onDone}
      />
    </>
  );
}

/**
 * Floats while rows are selected. Only offers the actions that would change something,
 * each with the number of stores it affects, so the reseller knows the impact before clicking.
 */
export function BulkActionsBar({
  rows,
  onClear,
}: {
  rows: readonly ListingOverviewRow[];
  onClear: () => void;
}) {
  if (rows.length === 0) {
    return null;
  }
  const stores = countStores(rows);
  return (
    <section
      aria-label="Ações em lote"
      data-bulk-actions=""
      className="sticky bottom-[max(1rem,env(safe-area-inset-bottom))] z-20 mx-auto mt-4 flex w-fit max-w-full flex-wrap items-center justify-center gap-1 rounded-full border border-border bg-popover p-1.5 pl-4 text-popover-foreground"
    >
      <p className="text-sm font-medium whitespace-nowrap" aria-live="polite">
        {plural(rows.length, "produto", "produtos")}
        <span className="text-muted-foreground"> · {plural(stores.total, "loja", "lojas")}</span>
      </p>
      <span aria-hidden="true" className="mx-2 h-5 w-px bg-border" />
      <BulkActions listingIds={rows.map((row) => row.listingId)} stores={stores} onDone={onClear} />
      <BulkDeleteButton rows={rows} onDone={onClear} />
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label="Limpar seleção"
        className="text-muted-foreground"
        onClick={onClear}
      >
        <Icon icon={CloseIcon} aria-hidden="true" />
      </Button>
    </section>
  );
}
