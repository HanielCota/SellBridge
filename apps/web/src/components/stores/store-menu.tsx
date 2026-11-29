import { ChatRoundDotsIcon, MenuDotsIcon, ShopIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { Link } from "@tanstack/react-router";
import { useId, useRef } from "react";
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
import type { StoreWithActivity } from "@/features/stores/store-card-state";

// Each action keeps the icon of its function across the app (docs/PLANO-UX-ICONES.md):
// publishing is the paper plane, listings the megaphone, and disconnecting never borrows sign-out.
const PublishIcon = ACTION_ICONS.publish.icon;
const SuppliersIcon = ACTION_ICONS.suppliers.icon;
const ListingsIcon = ACTION_ICONS.listings.icon;
const DisconnectIcon = ACTION_ICONS.disconnectStore.icon;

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
    <DropdownMenuItem asChild>
      <Link
        to="/suporte/novo"
        search={supportTicketSearch({ kind: "store", id: storeId, name: storeName })}
      >
        <Icon icon={ChatRoundDotsIcon} aria-hidden="true" />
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
    <DropdownMenuItem asChild>
      <Link to="/suporte/fornecedores/novo" search={{ loja: store.id }}>
        <Icon icon={ShopIcon} aria-hidden="true" />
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
      <DropdownMenuItem asChild>
        <Link to="/catalogo" search={{ store: store.id }}>
          <Icon icon={PublishIcon} aria-hidden="true" />
          Publicar produtos
        </Link>
      </DropdownMenuItem>
      <DropdownMenuItem asChild>
        <Link to="/publicacoes">
          <Icon icon={ListingsIcon} aria-hidden="true" />
          Ver publicações
        </Link>
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={actions.onManageSuppliers}>
        <Icon icon={SuppliersIcon} aria-hidden="true" />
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
      >
        <Icon icon={DisconnectIcon} aria-hidden="true" />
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
            className="-mt-0.5 -mr-1.5 shrink-0 rounded-full text-muted-foreground"
          >
            <Icon icon={MenuDotsIcon} weight="bold" className="size-5" aria-hidden="true" />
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
