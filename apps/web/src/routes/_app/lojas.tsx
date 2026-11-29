import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/components/icons/icon";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useLocation, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { optionalParameter } from "@sellbridge/shared/schemas";
import type { StoreSupplier } from "@sellbridge/database/repositories";
import { ErrorState } from "@/components/feedback/error-state";
import { PageHeader } from "@/components/layout/page-header";
import type { PickableSupplier } from "@/components/onboarding/supplier-picker";
import { AddStore, type NewStoreSupplier } from "@/components/stores/add-store";
import {
  ReconnectResumeDialog,
  type ReconnectedStore,
} from "@/components/stores/reconnect-resume-dialog";
import { StoresLockContext } from "@/components/stores/stores-lock";
import {
  DisconnectStoreDialog,
  type StoreToDisconnect,
} from "@/components/stores/disconnect-store-dialog";
import {
  SellSupplierInStores,
  type SellSupplierStore,
} from "@/components/stores/sell-supplier-in-stores";
import { StoreList, type StoreWithActivity } from "@/components/stores/store-list";
import {
  NewStoreSupplierDialog,
  StoreSupplierDialog,
  type StoreSuppliersTarget,
  useSellerSupplierActions,
} from "@/components/stores/store-supplier-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import {
  STORE_CONNECT_ERROR_CODES,
  STORE_CONNECT_ERROR_MESSAGES,
} from "@/features/stores/store-connect-errors";
import type { NewStoreBlock } from "@/features/billing/new-store-block";
import type { MarketplaceOption } from "@/features/stores/stores.functions";
import { storesQueryOptions } from "@/features/stores/stores.queries";
import { storeSuppliersQueryOptions } from "@/features/stores/store-suppliers.queries";
import { errorMessage } from "@/lib/errors";
import { prefetchOnServer } from "@/lib/prefetch";

/** Codes and ids only: text from the URL is never shown as the app's own message. */
const storesSearchSchema = z.object({
  conectada: optionalParameter(z.uuid()),
  erro: optionalParameter(z.enum(STORE_CONNECT_ERROR_CODES)),
  /** "Vender este fornecedor": offered to the shops already connected, and picked for a new one. */
  fornecedor: optionalParameter(z.uuid()),
  /** A reconnected store whose listings the disconnection paused: the page asks to resume them. */
  reativar: optionalParameter(z.uuid()),
});

export const Route = createFileRoute("/_app/lojas")({
  validateSearch: storesSearchSchema,
  loader: ({ context }) =>
    Promise.all([
      prefetchOnServer(context.queryClient, storesQueryOptions()),
      prefetchOnServer(context.queryClient, storeSuppliersQueryOptions()),
    ]),
  head: () => ({ meta: [{ title: "Lojas | SellBridge" }] }),
  component: StoresPage,
});

/** How long the reconnection notice stays: it carries a step the reseller still has to take. */
const PAUSED_NOTICE_DURATION_MILLISECONDS = 15_000;

function pausedAfterReconnection(count: number): string {
  const listings =
    count === 1
      ? "1 anúncio desta loja continua pausado"
      : `${count.toLocaleString("pt-BR")} anúncios desta loja continuam pausados`;
  return `${listings}, com estoque zero no marketplace. Para voltar a vender, reative em Publicações.`;
}

function useOAuthResultToast() {
  const search = Route.useSearch();
  const stores = useQuery(storesQueryOptions());
  const connected = stores.data?.stores.find((store) => store.id === search.conectada);
  const connectedName = connected?.shopName;
  const pausedListings = connected?.activity.pausedListings ?? 0;
  const pausedByDisconnection = connected?.activity.pausedByDisconnection ?? 0;
  const navigate = useNavigate({ from: Route.fullPath });
  const shownKey = useRef<string | null>(null);
  useEffect(() => {
    if (!search.conectada && !search.erro) {
      return;
    }
    // The store's name comes from the list, not the URL: wait for it before saying it.
    if (search.conectada && stores.isPending) {
      return;
    }
    const key = `${search.conectada ?? ""}|${search.erro ?? ""}`;
    if (shownKey.current === key) {
      return;
    }
    shownKey.current = key;
    if (search.conectada) {
      // Disconnecting paused the store's listings; reconnecting leaves them paused on purpose.
      const pausedNotice = {
        description: pausedAfterReconnection(pausedListings),
        duration: PAUSED_NOTICE_DURATION_MILLISECONDS,
        action: {
          label: "Ver anúncios pausados",
          onClick: () => void navigate({ to: "/publicacoes", search: { status: "paused" } }),
        },
      };
      const title = connectedName ? `Loja "${connectedName}" conectada` : "Loja conectada";
      // What the disconnection paused is asked about (useReconnectQuestion); other pauses keep
      // the reminder.
      if (pausedByDisconnection > 0) {
        void navigate({ search: { reativar: search.conectada }, replace: true });
        return;
      }
      toast.success(title, pausedListings > 0 ? pausedNotice : undefined);
    }
    if (search.erro) {
      toast.error(STORE_CONNECT_ERROR_MESSAGES[search.erro]);
    }
    void navigate({ search: {}, replace: true });
  }, [
    connectedName,
    navigate,
    pausedByDisconnection,
    pausedListings,
    search.conectada,
    search.erro,
    stores.isPending,
  ]);
}

/** The reconnection question, while the URL names the store and it still has listings to resume. */
function useReconnectQuestion() {
  const search = Route.useSearch();
  const stores = useQuery(storesQueryOptions());
  const navigate = useNavigate({ from: Route.fullPath });
  const store = stores.data?.stores.find((candidate) => candidate.id === search.reativar);
  const pausedListings = store?.activity.pausedByDisconnection ?? 0;
  const reconnected: ReconnectedStore | null =
    store === undefined || pausedListings === 0
      ? null
      : {
          id: store.id,
          title: store.shopName ? `Loja "${store.shopName}" conectada` : "Loja conectada",
          pausedListings,
        };
  const close = () => void navigate({ search: {}, replace: true });
  return { reconnected, close };
}

function StoresPage() {
  useOAuthResultToast();
  const { reconnected, close: closeReconnected } = useReconnectQuestion();
  const { session } = Route.useRouteContext();
  const isImpersonating = session.impersonatedBy !== null;
  return (
    <StoresLockContext value={isImpersonating}>
      <PageHeader
        title="Lojas"
        description="Suas lojas nos marketplaces, com o que cada uma vendeu nos últimos 30 dias."
      />
      {isImpersonating ? (
        <p className="rounded-2xl bg-muted/60 p-4 text-sm text-muted-foreground">
          Conectar e desconectar lojas ficam travados enquanto você usa o app como este cliente.
        </p>
      ) : null}
      <StoresContent />
      <ReconnectResumeDialog store={reconnected} onClose={closeReconnected} />
    </StoresLockContext>
  );
}

const ONBOARDING_STEPS = [
  "Autorize o SellBridge na sua conta do marketplace.",
  "Publique os produtos dos fornecedores escolhidos para a loja.",
  "Pedidos, estoque e preço se atualizam sozinhos.",
] as const;

interface NewStoreChoice {
  supplier: NewStoreSupplier | null;
  onChooseSupplier: () => void;
  /** Set when the plan holds no new store: the marketplaces give way to the plans. */
  planBlock?: NewStoreBlock | null;
}

function FirstStoreOnboarding({
  marketplaces,
  choice,
}: {
  marketplaces: MarketplaceOption[];
  choice: NewStoreChoice;
}) {
  return (
    <section
      aria-labelledby="first-store"
      className="surface-card grid gap-8 rounded-3xl bg-card p-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:p-8"
    >
      <div className="space-y-6">
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">Nenhuma loja conectada</p>
          <h2 id="first-store" className="text-3xl leading-tight font-semibold tracking-tight">
            Conecte sua primeira loja
          </h2>
        </div>
        <ol className="space-y-4">
          {ONBOARDING_STEPS.map((step, index) => (
            <li key={step} className="flex gap-3">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand/15 text-sm font-semibold text-brand-text">
                {index + 1}
              </span>
              <p className="pt-1 text-sm text-muted-foreground">{step}</p>
            </li>
          ))}
        </ol>
      </div>
      <AddStore
        marketplaces={marketplaces}
        supplier={choice.supplier}
        onChooseSupplier={choice.onChooseSupplier}
        planBlock={choice.planBlock ?? null}
      />
    </section>
  );
}

const ADD_STORE_ANCHOR = "adicionar-loja";

/**
 * The list loads after a client navigation, so the router's own hash scroll runs before this
 * section exists; it brings itself into view once mounted when the link pointed at it.
 */
function useScrollIntoViewOnHash(anchor: string) {
  const ref = useRef<HTMLElement>(null);
  const hash = useLocation({ select: (location) => location.hash });
  useEffect(() => {
    if (hash !== anchor) {
      return;
    }
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    ref.current?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
  }, [anchor, hash]);
  return ref;
}

function AddStoreSection({
  marketplaces,
  choice,
  sellInExisting,
}: {
  marketplaces: MarketplaceOption[];
  choice: NewStoreChoice;
  /** "Vender este fornecedor": the shops that could sell it, above the new shop. */
  sellInExisting: ReactNode;
}) {
  const ref = useScrollIntoViewOnHash(ADD_STORE_ANCHOR);
  return (
    <section
      ref={ref}
      id={ADD_STORE_ANCHOR}
      aria-labelledby="add-store"
      className="scroll-mt-28 space-y-2 pt-6"
    >
      {sellInExisting === null ? null : <div className="pb-4">{sellInExisting}</div>}
      <h2 id="add-store" className="px-5 text-footnote font-normal text-muted-foreground">
        Adicionar loja
      </h2>
      <AddStore
        marketplaces={marketplaces}
        supplier={choice.supplier}
        onChooseSupplier={choice.onChooseSupplier}
        planBlock={choice.planBlock ?? null}
      />
    </section>
  );
}

function toNewStoreSupplier(supplier: StoreSupplier | PickableSupplier): NewStoreSupplier {
  return {
    id: supplier.id,
    name: supplier.name,
    logoUrl: supplier.logoUrl,
    place: `${supplier.niche} · ${supplier.city} - ${supplier.state}`,
  };
}

/**
 * The supplier the next shop sells: the one picked here, else, for a first shop, the one picked
 * during onboarding. Further shops ask which supplier to start with.
 */
function useNewStoreChoice(hasStores: boolean) {
  const { fornecedor } = Route.useSearch();
  const suppliers = useQuery(storeSuppliersQueryOptions(fornecedor));
  const [picked, setPicked] = useState<NewStoreSupplier | null>(null);
  const [isPicking, setIsPicking] = useState(false);
  const starter =
    suppliers.data?.pickedSupplier ?? (hasStores ? null : suppliers.data?.starterSupplier) ?? null;
  const fallback = starter === null ? null : toNewStoreSupplier(starter);
  const choice: NewStoreChoice = {
    supplier: picked ?? fallback,
    onChooseSupplier: () => setIsPicking(true),
  };
  const dialog = (
    <NewStoreSupplierDialog
      open={isPicking}
      currentSupplierId={choice.supplier?.id ?? null}
      onPicked={(supplier) => {
        setPicked(toNewStoreSupplier(supplier));
        setIsPicking(false);
      }}
      onClose={() => setIsPicking(false)}
    />
  );
  return { choice, dialog };
}

function supplierLabels(suppliers: readonly StoreSupplier[] | undefined) {
  return new Map(
    (suppliers ?? []).map((supplier) => [
      supplier.id,
      { name: supplier.name, active: supplier.active },
    ]),
  );
}

/** Shops connected before suppliers were linked, or whose suppliers were deleted, wait for one. */
function PendingSupplierNotice({ stores }: { stores: readonly StoreWithActivity[] }) {
  const pending = stores.filter(
    (store) => store.supplierIds.length === 0 && store.status !== "disconnected",
  ).length;
  if (pending === 0) {
    return null;
  }
  return (
    <Alert className="border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200">
      <Icon icon={AlertCircleIcon} weight="tinted" aria-hidden="true" />
      <AlertDescription className="text-current">
        {pending === 1
          ? "1 loja ainda não tem fornecedor."
          : `${pending.toLocaleString("pt-BR")} lojas ainda não têm fornecedor.`}{" "}
        Escolha um fornecedor para cada loja para publicar os produtos dele. Os anúncios existentes
        continuam vendendo.
      </AlertDescription>
    </Alert>
  );
}

/** The shop whose suppliers are being managed, read live so the dialog follows each change. */
function suppliersTargetOf(
  stores: readonly StoreWithActivity[],
  storeId: string | null,
  suppliers: readonly StoreSupplier[] | undefined,
): StoreSuppliersTarget | null {
  const store = stores.find((item) => item.id === storeId);
  // Until the names load, a shop that sells suppliers would look pending and open the picker.
  if (store === undefined || (suppliers === undefined && store.supplierIds.length > 0)) {
    return null;
  }
  const byId = new Map((suppliers ?? []).map((supplier) => [supplier.id, supplier]));
  return {
    storeId: store.id,
    storeName: store.shopName,
    suppliers: store.supplierIds.flatMap((supplierId) => {
      const supplier = byId.get(supplierId);
      return supplier === undefined ? [] : [supplier];
    }),
  };
}

/** The shops that still count, each saying whether it already sells the chosen supplier. */
function sellSupplierStores(
  stores: readonly StoreWithActivity[],
  labels: ReadonlyMap<string, string>,
  supplierId: string,
): SellSupplierStore[] {
  return stores
    .filter((store) => store.status !== "disconnected")
    .map((store) => ({
      id: store.id,
      shopName: store.shopName,
      marketplace: store.marketplace,
      marketplaceLabel: labels.get(store.marketplace) ?? store.marketplace,
      sells: store.supplierIds.includes(supplierId),
    }));
}

/** The supplier the reseller came to sell, offered to the shops it already has. */
function useSellInExisting(
  stores: readonly StoreWithActivity[],
  labels: ReadonlyMap<string, string>,
): ReactNode {
  const { fornecedor } = Route.useSearch();
  const picked = useQuery(storeSuppliersQueryOptions(fornecedor)).data?.pickedSupplier ?? null;
  if (picked === null) {
    return null;
  }
  const choices = sellSupplierStores(stores, labels, picked.id);
  if (choices.length === 0) {
    return null;
  }
  return <SellSupplierInStores supplier={{ id: picked.id, name: picked.name }} stores={choices} />;
}

function StoresContent() {
  const query = useQuery(storesQueryOptions());
  const suppliers = useQuery(storeSuppliersQueryOptions());
  const [pendingDisconnect, setPendingDisconnect] = useState<StoreToDisconnect | null>(null);
  const [suppliersStoreId, setSuppliersStoreId] = useState<string | null>(null);
  const supplierActions = useSellerSupplierActions();
  const newStore = useNewStoreChoice((query.data?.stores.length ?? 0) > 0);
  const labels = new Map(
    (query.data?.marketplaces ?? []).map((option) => [option.id, option.label]),
  );
  const sellInExisting = useSellInExisting(query.data?.stores ?? [], labels);
  if (query.isPending) {
    return (
      <output className="block space-y-8" aria-busy="true" aria-label="Carregando lojas">
        <Skeleton className="h-20 rounded-3xl" />
        <Skeleton className="h-64 rounded-3xl" />
      </output>
    );
  }
  if (query.isError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }
  const { stores, marketplaces, newStoreBlock } = query.data;
  const choice = { ...newStore.choice, planBlock: newStoreBlock };
  if (stores.length === 0) {
    return (
      <>
        <FirstStoreOnboarding marketplaces={marketplaces} choice={choice} />
        {newStore.dialog}
      </>
    );
  }
  return (
    <>
      <section aria-label="Suas lojas" className="space-y-4">
        <PendingSupplierNotice stores={stores} />
        <StoreList
          stores={stores}
          labels={labels}
          suppliers={supplierLabels(suppliers.data?.suppliers)}
          onDisconnect={(store) => setPendingDisconnect({ id: store.id, name: store.shopName })}
          onManageSuppliers={(store) => setSuppliersStoreId(store.id)}
        />
      </section>
      <AddStoreSection
        marketplaces={marketplaces}
        choice={choice}
        sellInExisting={sellInExisting}
      />
      <DisconnectStoreDialog store={pendingDisconnect} onClose={() => setPendingDisconnect(null)} />
      <StoreSupplierDialog
        target={suppliersTargetOf(stores, suppliersStoreId, suppliers.data?.suppliers)}
        actions={supplierActions}
        onClose={() => setSuppliersStoreId(null)}
      />
      {newStore.dialog}
    </>
  );
}
