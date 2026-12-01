import { AddIcon, DangerCircleIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useLocation, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { optionalParameter } from "@sellbridge/shared/schemas";
import type { StoreSupplier } from "@sellbridge/database/repositories";
import { ErrorState } from "@/components/feedback/error-state";
import { PageHeader } from "@/components/layout/page-header";
import type { PickableSupplier } from "@/components/onboarding/supplier-picker";
import { ConnectStore, type NewStoreSupplier } from "@/components/stores/connect-store";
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
import { StoreBridge } from "@/components/stores/store-bridge";
import { StoreGrid } from "@/components/stores/store-card";
import { StoresSummary } from "@/components/stores/stores-summary";
import {
  NewStoreSupplierDialog,
  StoreSupplierDialog,
  type StoreSuppliersTarget,
  useSellerSupplierActions,
} from "@/components/stores/store-supplier-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  STORE_CONNECT_ERROR_CODES,
  STORE_CONNECT_ERROR_MESSAGES,
} from "@/features/stores/store-connect-errors";
import type { NewStoreBlock } from "@/features/billing/new-store-block";
import type { listStores, MarketplaceOption } from "@/features/stores/stores.functions";
import { storesTotals, type StoreWithActivity } from "@/features/stores/store-card-state";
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
      <StoresContent isImpersonating={isImpersonating} />
      <ReconnectResumeDialog store={reconnected} onClose={closeReconnected} />
    </StoresLockContext>
  );
}

const ADD_STORE_ANCHOR = "adicionar-loja";

function StoresHeader({ hasStores }: { hasStores: boolean }) {
  return (
    <PageHeader
      title="Lojas"
      description="Como cada loja está e o que vendeu nos últimos 30 dias."
      actions={
        hasStores ? (
          <Button asChild>
            <Link to="/lojas" hash={ADD_STORE_ANCHOR}>
              <Icon icon={AddIcon} weight="bold" aria-hidden="true" />
              Conectar loja
            </Link>
          </Button>
        ) : undefined
      }
    />
  );
}

function ImpersonationNotice({ isImpersonating }: { isImpersonating: boolean }) {
  if (!isImpersonating) {
    return null;
  }
  return (
    <p className="rounded-2xl bg-muted/60 p-4 text-sm text-muted-foreground">
      Conectar e desconectar lojas ficam travados enquanto você usa o app como este cliente.
    </p>
  );
}

const FIRST_STORE_STEPS = [
  { title: "Autorize o SellBridge", text: "Entre com a conta da sua loja no marketplace." },
  { title: "Publique os produtos", text: "Escolha o que vender dos fornecedores da loja." },
  { title: "Deixe no automático", text: "Pedidos, estoque e preço se atualizam sozinhos." },
] as const;

interface NewStoreChoice {
  supplier: NewStoreSupplier | null;
  onChooseSupplier: () => void;
  /** Set when the plan holds no new store: the marketplaces give way to the plans. */
  planBlock: NewStoreBlock | null;
}

function FirstStoreIntro() {
  return (
    <div className="space-y-6">
      <div className="flex justify-start">
        <StoreBridge marketplace="mercado_livre" status="idle" />
      </div>
      <div className="space-y-2">
        <h2
          id="first-store"
          className="font-heading text-2xl leading-tight font-semibold tracking-tight text-balance"
        >
          Conecte sua primeira loja
        </h2>
        <p className="text-sm text-muted-foreground">
          Em poucos minutos sua loja passa a vender os produtos dos fornecedores, sem estoque
          próprio.
        </p>
      </div>
      <ol className="space-y-3">
        {FIRST_STORE_STEPS.map((step, index) => (
          <li key={step.title} className="flex gap-3">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand/15 text-sm font-semibold text-brand-text">
              {index + 1}
            </span>
            <span className="min-w-0 pt-0.5">
              <span className="block text-sm font-medium">{step.title}</span>
              <span className="block text-footnote text-muted-foreground">{step.text}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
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
      className="motion-rise surface-card grid gap-8 rounded-3xl bg-card p-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-12 lg:p-8"
    >
      <FirstStoreIntro />
      <ConnectStore
        marketplaces={marketplaces}
        supplier={choice.supplier}
        onChooseSupplier={choice.onChooseSupplier}
        planBlock={choice.planBlock}
      />
    </section>
  );
}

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
      className="motion-rise surface-card scroll-mt-28 space-y-6 rounded-3xl bg-card p-5 [--enter-delay:240ms] sm:p-6"
    >
      <div className="space-y-1">
        <h2 id="add-store" className="section-title">
          Conectar loja
        </h2>
        <p className="text-sm text-muted-foreground">
          Cada loja vende os produtos dos fornecedores que você escolher para ela.
        </p>
      </div>
      {sellInExisting === null ? null : (
        <div className="border-b border-border pb-6">{sellInExisting}</div>
      )}
      <ConnectStore
        marketplaces={marketplaces}
        supplier={choice.supplier}
        onChooseSupplier={choice.onChooseSupplier}
        planBlock={choice.planBlock}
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
  const choice: Omit<NewStoreChoice, "planBlock"> = {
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
    <Alert className="motion-rise rounded-2xl border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200">
      <Icon icon={DangerCircleIcon} aria-hidden="true" />
      <AlertDescription className="text-current">
        {pending === 1
          ? "1 loja ainda não tem fornecedor."
          : `${pending.toLocaleString("pt-BR")} lojas ainda não têm fornecedor.`}{" "}
        Escolha o fornecedor de cada uma para publicar os produtos dele. Os anúncios que já estão no
        ar continuam vendendo.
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

/** The summary strip and the store cards in their own shape while the list loads. */
function StoresLoading() {
  return (
    <output className="block space-y-6" aria-busy="true" aria-label="Carregando lojas">
      <SummarySkeleton />
      <div className="space-y-4">
        <Skeleton className="h-5 w-28" />
        <div className="grid gap-4 lg:grid-cols-2">
          <StoreCardSkeleton />
          <StoreCardSkeleton />
        </div>
      </div>
    </output>
  );
}

function SummarySkeleton() {
  return (
    <div className="surface-card grid gap-x-6 gap-y-5 rounded-3xl bg-card p-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.2fr)_repeat(3,minmax(0,1fr))] lg:items-center">
      <div className="space-y-2 rounded-2xl bg-muted/60 p-4 sm:col-span-2 lg:col-span-1">
        <Skeleton className="h-3.5 w-28" />
        <Skeleton className="h-8 w-32" />
        <Skeleton className="h-3.5 w-24" />
      </div>
      {Array.from({ length: 3 }, (_, index) => (
        <div key={index} className="flex gap-3 ps-3 pe-3 pb-3 lg:py-3">
          <Skeleton className="size-9 shrink-0 rounded-xl" />
          <div className="w-full space-y-2">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-6 w-10" />
            <Skeleton className="h-3.5 w-28" />
          </div>
        </div>
      ))}
    </div>
  );
}

function StoreCardSkeleton() {
  return (
    <div className="surface-card flex flex-col rounded-3xl bg-card">
      <div className="flex flex-col gap-4 p-5">
        <div className="flex items-start gap-3.5">
          <Skeleton className="size-12 shrink-0 rounded-2xl" />
          <div className="w-full space-y-2 pt-0.5">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-5 w-32 rounded-full" />
          </div>
        </div>
        <Skeleton className="h-[4.5rem] w-full rounded-2xl" />
        <Skeleton className="h-4 w-48" />
      </div>
      <div className="flex min-h-14 items-center justify-between gap-3 border-t border-border px-5 py-2.5">
        <Skeleton className="h-3.5 w-52" />
        <Skeleton className="h-8 w-24 rounded-xl" />
      </div>
    </div>
  );
}

type StoresData = Awaited<ReturnType<typeof listStores>>;

function YourStores({
  stores,
  labels,
}: {
  stores: StoreWithActivity[];
  labels: ReadonlyMap<string, string>;
}) {
  const suppliers = useQuery(storeSuppliersQueryOptions());
  const [pendingDisconnect, setPendingDisconnect] = useState<StoreToDisconnect | null>(null);
  const [suppliersStoreId, setSuppliersStoreId] = useState<string | null>(null);
  const supplierActions = useSellerSupplierActions();
  return (
    <section aria-labelledby="your-stores" className="space-y-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="your-stores" className="section-title">
          Suas lojas
        </h2>
        <span className="text-footnote text-muted-foreground tabular-nums">
          {stores.length === 1 ? "1 loja" : `${stores.length.toLocaleString("pt-BR")} lojas`}
        </span>
      </div>
      <PendingSupplierNotice stores={stores} />
      <StoreGrid
        stores={stores}
        labels={labels}
        suppliers={supplierLabels(suppliers.data?.suppliers)}
        onDisconnect={(store) => setPendingDisconnect({ id: store.id, name: store.shopName })}
        onManageSuppliers={(store) => setSuppliersStoreId(store.id)}
      />
      <DisconnectStoreDialog store={pendingDisconnect} onClose={() => setPendingDisconnect(null)} />
      <StoreSupplierDialog
        target={suppliersTargetOf(stores, suppliersStoreId, suppliers.data?.suppliers)}
        actions={supplierActions}
        onClose={() => setSuppliersStoreId(null)}
      />
    </section>
  );
}

function StoresBody({ data }: { data: StoresData }) {
  const { stores, marketplaces, newStoreBlock } = data;
  const newStore = useNewStoreChoice(stores.length > 0);
  const labels = new Map(marketplaces.map((option) => [option.id, option.label]));
  const sellInExisting = useSellInExisting(stores, labels);
  const choice: NewStoreChoice = { ...newStore.choice, planBlock: newStoreBlock };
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
      <StoresSummary totals={storesTotals(stores)} />
      <YourStores stores={stores} labels={labels} />
      <AddStoreSection
        marketplaces={marketplaces}
        choice={choice}
        sellInExisting={sellInExisting}
      />
      {newStore.dialog}
    </>
  );
}

function StoresContent({ isImpersonating }: { isImpersonating: boolean }) {
  const query = useQuery(storesQueryOptions());
  const hasStores = (query.data?.stores.length ?? 0) > 0;
  return (
    <>
      <StoresHeader hasStores={hasStores} />
      <ImpersonationNotice isImpersonating={isImpersonating} />
      {query.isPending ? <StoresLoading /> : null}
      {query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : null}
      {query.data === undefined ? null : <StoresBody data={query.data} />}
    </>
  );
}
