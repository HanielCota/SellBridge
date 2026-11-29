import { BubbleChatIcon, MoreHorizontalIcon, Store01Icon } from "@hugeicons/core-free-icons";
import { Icon } from "@/components/icons/icon";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId, useRef } from "react";
import { ACTION_ICONS, CONTROL_HINTS } from "@/components/icons/action-icons";
import { Hint } from "@/components/ui/hint";
import { storeHealth } from "@sellbridge/shared/store-attention";
import { StoreHealthSection, storeHealthSummary } from "@/components/stores/store-health";
import { StoreStatusChip } from "@/components/stores/store-status-badge";
import { STORES_LOCKED_REASON, useStoresLocked } from "@/components/stores/stores-lock";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { supportTicketSearch } from "@/features/support/talk-to-support";
import { cn } from "@/lib/utils";
import type { StoreWithActivity } from "./store-list";

// Each action keeps the icon of its function across the app (docs/PLANO-UX-ICONES.md):
// publishing is the paper plane, listings the megaphone, and disconnecting never borrows sign-out.
const PublishIcon = ACTION_ICONS.publish.icon;
const SuppliersIcon = ACTION_ICONS.suppliers.icon;
const ListingsIcon = ACTION_ICONS.listings.icon;
const DisconnectIcon = ACTION_ICONS.disconnectStore.icon;

/** The tinted square each menu action sits in, colored by what the action does. */
const MENU_TILE_TONES = {
  publish:
    "bg-emerald-500/14 text-emerald-600 group-data-highlighted/dropdown-menu-item:bg-emerald-500/22 dark:text-emerald-400",
  view: "bg-sky-500/14 text-sky-600 group-data-highlighted/dropdown-menu-item:bg-sky-500/22 dark:text-sky-400",
  supplier:
    "bg-violet-500/14 text-violet-600 group-data-highlighted/dropdown-menu-item:bg-violet-500/22 dark:text-violet-400",
  danger: "bg-destructive/12 group-data-highlighted/dropdown-menu-item:bg-destructive/22",
} as const;

/**
 * The tile already carries the danger color, so the highlighted row keeps the neutral lift
 * instead of stacking a red wash behind a red square.
 */
const NEUTRAL_DESTRUCTIVE_HIGHLIGHT =
  "data-[variant=destructive]:data-highlighted:bg-foreground/9 dark:data-[variant=destructive]:data-highlighted:bg-foreground/9";

function MenuTile({ tone, children }: { tone: keyof typeof MENU_TILE_TONES; children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-lg transition-colors duration-100",
        MENU_TILE_TONES[tone],
      )}
    >
      {children}
    </span>
  );
}

/** What the store menu offers: who it is, where to go next and, set apart, disconnecting. */
export interface StoreRowActions {
  onDisconnect: () => void;
  onManageSuppliers: () => void;
}

/** Who the store is, its status and its health, above the actions. */
function StoreMenuHeader({
  store,
  storeName,
  marketplaceLabel,
}: {
  store: StoreWithActivity;
  storeName: string;
  marketplaceLabel: string;
}) {
  return (
    <>
      <DropdownMenuLabel className="flex items-center gap-3 px-2.5 pt-2 pb-2.5">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-foreground">{storeName}</span>
          <span className="block truncate text-xs font-normal">{marketplaceLabel}</span>
        </span>
        <StoreStatusChip status={storeHealth(store)} />
      </DropdownMenuLabel>
      <StoreHealthSection store={{ ...store, lastSyncedAt: store.activity.lastSyncedAt }} />
    </>
  );
}

/** Opens "Novo chamado" already about this store (item 27.a). */
function TalkToSupportItem({ storeId, storeName }: { storeId: string; storeName: string }) {
  return (
    <DropdownMenuItem asChild className="gap-2.5 py-1.5 pl-1.5">
      <Link
        to="/suporte/novo"
        search={supportTicketSearch({ kind: "store", id: storeId, name: storeName })}
      >
        <MenuTile tone="view">
          <Icon icon={BubbleChatIcon} weight="bold" />
        </MenuTile>
        Falar com o suporte
      </Link>
    </DropdownMenuItem>
  );
}

/** Opens a conversation with this store's supplier; a store without one has nobody to talk to. */
function TalkToSupplierItem({ store }: { store: StoreWithActivity }) {
  if (store.supplierIds.length === 0) {
    return null;
  }
  return (
    <DropdownMenuItem asChild className="gap-2.5 py-1.5 pl-1.5">
      <Link to="/suporte/fornecedores/novo" search={{ loja: store.id }}>
        <MenuTile tone="supplier">
          <Icon icon={Store01Icon} weight="bold" />
        </MenuTile>
        Falar com o fornecedor
      </Link>
    </DropdownMenuItem>
  );
}

function StoreMenuEntries({
  store,
  storeName,
  marketplaceLabel,
  actions,
}: {
  store: StoreWithActivity;
  storeName: string;
  marketplaceLabel: string;
  actions: StoreRowActions;
}) {
  const locked = useStoresLocked();
  return (
    <>
      <StoreMenuHeader store={store} storeName={storeName} marketplaceLabel={marketplaceLabel} />
      <DropdownMenuSeparator />
      <DropdownMenuItem asChild className="gap-2.5 py-1.5 pl-1.5">
        <Link to="/catalogo" search={{ store: store.id }}>
          <MenuTile tone="publish">
            <Icon icon={PublishIcon} weight="bold" />
          </MenuTile>
          Publicar produtos
        </Link>
      </DropdownMenuItem>
      <DropdownMenuItem asChild className="gap-2.5 py-1.5 pl-1.5">
        <Link to="/publicacoes">
          <MenuTile tone="view">
            <Icon icon={ListingsIcon} weight="bold" />
          </MenuTile>
          Ver publicações
        </Link>
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={actions.onManageSuppliers} className="gap-2.5 py-1.5 pl-1.5">
        <MenuTile tone="supplier">
          <Icon icon={SuppliersIcon} weight="bold" />
        </MenuTile>
        {store.supplierIds.length === 0 ? "Escolher fornecedor" : "Fornecedores da loja"}
      </DropdownMenuItem>
      <TalkToSupportItem storeId={store.id} storeName={storeName} />
      <TalkToSupplierItem store={store} />
      <DropdownMenuSeparator />
      <DropdownMenuItem
        variant="destructive"
        disabled={locked}
        title={locked ? STORES_LOCKED_REASON : undefined}
        onSelect={actions.onDisconnect}
        className={cn("gap-2.5 py-1.5 pl-1.5", NEUTRAL_DESTRUCTIVE_HIGHLIGHT)}
      >
        <MenuTile tone="danger">
          <Icon icon={DisconnectIcon} weight="bold" />
        </MenuTile>
        Desconectar
      </DropdownMenuItem>
    </>
  );
}

export function StoreMenu({
  store,
  storeName,
  marketplaceLabel,
  actions,
}: {
  store: StoreWithActivity;
  storeName: string;
  marketplaceLabel: string;
  actions: StoreRowActions;
}) {
  // Opened with the mouse, the menu leaves focus where it is on close; returning it to the
  // trigger would light up its keyboard focus ring for a pointer user.
  const openedWithPointer = useRef(false);
  const healthId = useId();
  return (
    <DropdownMenu>
      <span id={healthId} className="sr-only" suppressHydrationWarning>
        {storeHealthSummary({ ...store, lastSyncedAt: store.activity.lastSyncedAt })}
      </span>
      <Hint label={CONTROL_HINTS.storeActions} openOnTap={false}>
        <DropdownMenuTrigger asChild>
          <Button
            onPointerDown={() => {
              openedWithPointer.current = true;
            }}
            onKeyDown={() => {
              openedWithPointer.current = false;
            }}
            variant="ghost"
            size="icon-sm"
            aria-label={`Opções de ${storeName}`}
            aria-describedby={healthId}
            className="col-start-2 row-start-1 justify-self-end rounded-full text-muted-foreground md:col-start-5"
          >
            <Icon icon={MoreHorizontalIcon} weight="bold" className="size-5" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
      </Hint>
      {/* Beside the button it slides up on short screens; below it, "Desconectar" got hidden. */}
      <DropdownMenuContent
        side="left"
        align="start"
        collisionPadding={8}
        className="w-72"
        onCloseAutoFocus={(event) => {
          if (!openedWithPointer.current) {
            return;
          }
          event.preventDefault();
        }}
      >
        <StoreMenuEntries
          store={store}
          storeName={storeName}
          marketplaceLabel={marketplaceLabel}
          actions={actions}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
