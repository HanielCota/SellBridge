import type { ResellerConversationStore } from "@sellbridge/database/repositories";
import { useState } from "react";
import { SearchInput } from "@/components/data/search-input";
import { Icon } from "@/components/icons/icon";
import { ShopIcon } from "@/components/icons/solar";
import { OPTION_CLASS } from "@/components/support/new-ticket/choice-steps";
import {
  moveChoiceFocus,
  STEP_HEADING_IDS,
  StepHeading,
} from "@/components/support/new-ticket/step-parts";
import { cn } from "@/lib/utils";

/** Past this many stores the list gets a search box: a supplier may have many resellers. */
const SEARCH_FROM_STORES = 7;

function matchesSearch(store: ResellerConversationStore, search: string): boolean {
  const term = search.trim().toLocaleLowerCase("pt-BR");
  if (term === "") {
    return true;
  }
  return `${store.storeName} ${store.resellerName}`.toLocaleLowerCase("pt-BR").includes(term);
}

function StoreOption({
  store,
  onPick,
}: {
  store: ResellerConversationStore;
  onPick: (store: ResellerConversationStore) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onPick(store)}
      onKeyDown={moveChoiceFocus}
      className={cn(
        "flex items-start gap-2.5 rounded-2xl border bg-card px-3.5 py-3",
        OPTION_CLASS,
      )}
    >
      <Icon icon={ShopIcon} className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0">
        <span className="block text-sm font-medium">{store.storeName}</span>
        <span className="block text-sm text-muted-foreground">
          Revendedor: {store.resellerName}
        </span>
      </span>
    </button>
  );
}

function StoreOptions({
  stores,
  search,
  onPick,
}: {
  stores: readonly ResellerConversationStore[];
  search: string;
  onPick: (store: ResellerConversationStore) => void;
}) {
  const shown = stores.filter((store) => matchesSearch(store, search));
  if (shown.length === 0) {
    return (
      <p className="rounded-2xl bg-muted/50 p-4 text-sm">
        Nenhuma loja com “{search.trim()}”. Confira o nome da loja ou do revendedor.
      </p>
    );
  }
  return (
    <fieldset
      aria-labelledby={STEP_HEADING_IDS.store}
      className="m-0 grid min-w-0 grid-cols-1 gap-2 border-0 p-0 sm:grid-cols-2"
    >
      {shown.map((store) => (
        <StoreOption key={store.storeConnectionId} store={store} onPick={onPick} />
      ))}
    </fieldset>
  );
}

/** A supplier's step one: a store that sells its products, which picks the reseller. */
export function ResellerStoreStep({
  stores,
  total,
  onPick,
}: {
  stores: readonly ResellerConversationStore[];
  total: number;
  onPick: (store: ResellerConversationStore) => void;
}) {
  const [search, setSearch] = useState("");
  return (
    <div className="grid gap-3">
      <StepHeading
        id={STEP_HEADING_IDS.store}
        number={1}
        total={total}
        question="Com qual loja você quer falar?"
        help="Aparecem só as lojas que vendem os seus produtos."
      />
      {stores.length === 0 ? (
        <p className="rounded-2xl bg-muted/50 p-4 text-sm">
          Nenhuma loja vende os seus produtos ainda. Quando um revendedor escolher a sua marca, a
          loja dele aparece aqui.
        </p>
      ) : (
        <>
          {stores.length >= SEARCH_FROM_STORES ? (
            <SearchInput
              label="Buscar loja"
              placeholder="Nome da loja ou do revendedor"
              maxLength={100}
              value={search}
              onValueChange={setSearch}
            />
          ) : null}
          <StoreOptions stores={stores} search={search} onPick={onPick} />
        </>
      )}
    </div>
  );
}
