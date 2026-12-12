import { Icon } from "@/components/icons/icon";
import type { SellableCatalogProduct } from "@sellbridge/database/repositories";
import type { ListingGroupInput } from "@sellbridge/shared/listing-grouping";
import type { PriceRule } from "@sellbridge/shared/schemas";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { batchPriceProblem } from "@sellbridge/shared/fee-model";
import { useFeeSchedule } from "@/features/reports/fee-schedule.queries";
import { saleChannelsOf, type SaleChannels } from "@/features/listings/profit";
import { ACTION_ICONS } from "@/components/icons/action-icons";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  confirmedGroups,
  type GroupDraft,
  initialGroupDrafts,
  plannedListings,
} from "@/features/catalog/bulk-group-drafts";
import { bulkPriceCents, unreachableMarginMessage } from "@/features/catalog/bulk-price";
import { publishProductsInBulk } from "@/features/catalog/catalog.functions";
import { usePriceOverrides, usePriceRuleDraft } from "@/features/catalog/use-price-rule-draft";
import { errorMessage } from "@/lib/errors";
import { draftsWithPicks, keptProducts } from "@/features/catalog/model-variation-picks";
import { ListingGroupsStep } from "./bulk-listing-groups";
import { ModelVariationPicker } from "./model-variation-picker";
import { PriceRulePicker } from "./bulk-price-rule-picker";
import { BulkPublishResult, type PublishedBatch } from "./bulk-publish-result";
import { singleModelHeading } from "@/features/catalog/model-card";
import { pluralize } from "./bulk-publish-parts";
import { NoStores } from "./bulk-publish-stores";
import { type PublishStore, StorePicker, storesForProducts } from "./bulk-store-picker";

const PublishIcon = ACTION_ICONS.publish.icon;

export type { PublishStore } from "./bulk-store-picker";

function useBulkPublish(onPublished: (batch: PublishedBatch) => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      productIds: string[];
      storeConnectionIds: string[];
      priceRule: PriceRule;
      priceOverrides: Record<string, PriceRule>;
      groups: ListingGroupInput[];
    }) => publishProductsInBulk({ data: input }),
    // The dialog stays open on the batch's progress and honest result (item 14.c).
    onSuccess: async ({ skipped, targetIds }) => {
      onPublished({ targetIds, skipped });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["setup-progress"] }),
        queryClient.invalidateQueries({ queryKey: ["sellable-catalog"] }),
        // The page it opens next lists them: a cached list from 30 s ago would not.
        queryClient.invalidateQueries({ queryKey: ["listings"] }),
      ]);
    },
    onError: (error) => toast.error(errorMessage(error), { id: "action-error" }),
  });
}

/**
 * The batch's floor on screen, in the server's own words: a price rule that would lose money on
 * any product is said here, before the batch goes out to be refused.
 */
function useBatchFloorProblem(
  products: readonly SellableCatalogProduct[],
  draft: ReturnType<typeof usePriceRuleDraft>,
  overrides: ReturnType<typeof usePriceOverrides>,
  channels: SaleChannels,
): string | null {
  const schedule = useFeeSchedule();
  const isMargin = draft.kind === "margin";
  const priced = products.map((product) => {
    const rule = (isMargin ? overrides.rules[product.id] : undefined) ?? draft.rule;
    return { product, rule, priceCents: bulkPriceCents(product, rule, schedule, channels) };
  });
  const unreachable = priced.find((entry) => entry.priceCents === null);
  if (unreachable !== undefined && unreachable.rule.kind === "margin") {
    return unreachableMarginMessage(unreachable.product.title, unreachable.rule.percent);
  }
  return batchPriceProblem(
    priced.flatMap(({ product, priceCents }) =>
      priceCents === null
        ? []
        : [
            {
              title: product.title,
              costCents: product.costCents,
              weightGrams: product.weightGrams,
              priceCents,
            },
          ],
    ),
    schedule,
    channels,
  );
}

function FloorProblem({ problem }: { problem: string | null }) {
  if (problem === null) {
    return null;
  }
  return (
    <p role="alert" className="text-sm text-destructive">
      {problem}
    </p>
  );
}

/** The floor problem, the publish button and how many listings the batch makes. */
function PublishFooter({
  floorProblem,
  canSubmit,
  isPending,
  counts,
}: {
  floorProblem: string | null;
  canSubmit: boolean;
  isPending: boolean;
  counts: { products: number; stores: number; adjusted: number; listings: number; groups: number };
}) {
  const { listings } = counts;
  const batch =
    counts.groups === 0
      ? `${pluralize(counts.products, "produto", "produtos")} × ${pluralize(counts.stores, "loja", "lojas")}`
      : `${pluralize(counts.products, "produto", "produtos")} (${pluralize(counts.groups, "anúncio agrupado", "anúncios agrupados")}) em ${pluralize(counts.stores, "loja", "lojas")}`;
  return (
    <div className="space-y-2">
      <FloorProblem problem={floorProblem} />
      <Button type="submit" className="w-full" disabled={!canSubmit}>
        <Icon icon={PublishIcon} aria-hidden="true" />
        {isPending ? "Publicando…" : `Publicar em ${pluralize(counts.stores, "loja", "lojas")}`}
      </Button>
      <p className="text-center text-xs text-muted-foreground tabular-nums">
        {batch} = {pluralize(listings, "anúncio", "anúncios")}
        {counts.adjusted > 0 ? ` · ${counts.adjusted} com margem própria` : null}
      </p>
    </div>
  );
}

/** How the review opens; without it every store is ticked and the price is a margin. */
export interface BulkPublishStart {
  /** Ticked among the eligible stores; ids of other stores are ignored. */
  storeIds: ReadonlySet<string>;
  priceKind: "margin" | "suggested";
}

function startingStoreIds(
  stores: readonly PublishStore[],
  start: BulkPublishStart | undefined,
): ReadonlySet<string> {
  const ticked = stores.filter((store) => start === undefined || start.storeIds.has(store.id));
  return new Set(ticked.map((store) => store.id));
}

/** Step 2 of a batch with grouped listings: where she is, and the way back to the groups. */
function StoresStepHeader({ onBack }: { onBack: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="text-footnote font-medium text-muted-foreground">
        Etapa 2 de 2 · Lojas e preço
      </p>
      <Button type="button" variant="ghost" size="sm" onClick={onBack}>
        Voltar aos anúncios
      </Button>
    </div>
  );
}

/** How many products, stores, grouped listings and listings in all the footer names. */
function batchCounts(
  products: readonly SellableCatalogProduct[],
  groups: readonly ListingGroupInput[],
  chosenStores: readonly PublishStore[],
) {
  const productIds = products.map((product) => product.id);
  return {
    products: products.length,
    stores: chosenStores.length,
    groups: groups.length,
    listings: plannedListings({ productIds, groups, stores: chosenStores }),
  };
}

/** The stores, price rule and publishing of the batch, with the floor checked as she types. */
function useBatchForm(
  products: SellableCatalogProduct[],
  stores: PublishStore[],
  start: BulkPublishStart | undefined,
  onPublished: (batch: PublishedBatch) => void,
) {
  const [storeIds, setStoreIds] = useState(() => startingStoreIds(stores, start));
  const draft = usePriceRuleDraft(start?.priceKind);
  const overrides = usePriceOverrides();
  const mutation = useBulkPublish(onPublished);
  const isMargin = draft.kind === "margin";
  const channels = saleChannelsOf(stores.filter((store) => storeIds.has(store.id)));
  const floorProblem = useBatchFloorProblem(products, draft, overrides, channels);
  const canSubmit =
    storeIds.size > 0 &&
    draft.isValid &&
    (!isMargin || overrides.isValid) &&
    floorProblem === null &&
    !mutation.isPending;
  return {
    storeIds,
    setStoreIds,
    draft,
    overrides,
    mutation,
    isMargin,
    channels,
    floorProblem,
    canSubmit,
  };
}

/** Shopee may ask about a product in the batch: the card answers it later, the batch goes on. */
function ShopeeAskLaterNote({
  stores,
  storeIds,
}: {
  stores: readonly PublishStore[];
  storeIds: ReadonlySet<string>;
}) {
  if (!stores.some((store) => store.marketplace === "shopee" && storeIds.has(store.id))) {
    return null;
  }
  return (
    <p className="rounded-2xl bg-muted px-3 py-2 text-sm text-muted-foreground">
      Se a Shopee pedir alguma informação sobre um produto, a publicação dele fica em Publicações
      com o botão “Completar e publicar”.
    </p>
  );
}

function BulkPublishForm({
  products,
  stores,
  start,
  groups,
  onBack,
  onPublished,
}: {
  products: SellableCatalogProduct[];
  stores: PublishStore[];
  start: BulkPublishStart | undefined;
  /** The listings she confirmed in step 1; empty when the selection has none to group. */
  groups: ListingGroupInput[];
  onBack: (() => void) | null;
  onPublished: (batch: PublishedBatch) => void;
}) {
  const form = useBatchForm(products, stores, start, onPublished);
  const { storeIds, draft, overrides, isMargin, canSubmit } = form;
  return (
    <form
      noValidate
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit) {
          form.mutation.mutate({
            productIds: products.map((product) => product.id),
            storeConnectionIds: [...storeIds],
            priceRule: draft.rule,
            priceOverrides: isMargin ? overrides.rules : {},
            groups,
          });
        }
      }}
    >
      {onBack === null ? null : <StoresStepHeader onBack={onBack} />}
      <StorePicker stores={stores} selected={storeIds} onChange={form.setStoreIds} />
      <ShopeeAskLaterNote stores={stores} storeIds={storeIds} />
      <PriceRulePicker
        products={products}
        draft={draft}
        overrides={overrides}
        channels={form.channels}
      />
      <PublishFooter
        floorProblem={form.floorProblem}
        canSubmit={canSubmit}
        isPending={form.mutation.isPending}
        counts={{
          ...batchCounts(
            products,
            groups,
            stores.filter((store) => storeIds.has(store.id)),
          ),
          adjusted: isMargin ? overrides.count : 0,
        }}
      />
    </form>
  );
}

/**
 * The batch in one or two steps: when the selection has sizes and colours of the same product,
 * she first confirms the listings they become. Both steps stay mounted, so going back keeps the
 * stores and price she chose.
 */
function BulkPublishSteps({
  products,
  stores,
  start,
  onPublished,
}: {
  products: SellableCatalogProduct[];
  stores: PublishStore[];
  start: BulkPublishStart | undefined;
  onPublished: (batch: PublishedBatch) => void;
}) {
  const [drafts, setDrafts] = useState<GroupDraft[]>(() => initialGroupDrafts(products));
  // A model card is already one product: she lands on stores and price, with nothing to confirm.
  const [onGroups, setOnGroups] = useState(drafts.some((draft) => !draft.fromModel));
  const [deselected, setDeselected] = useState<ReadonlySet<string>>(() => new Set());
  // Model cards are picked by colour and size on the stores step; step 1 is for name groups.
  const modelDrafts = drafts.filter((draft) => draft.fromModel);
  const nameDrafts = drafts.filter((draft) => !draft.fromModel);
  const hasGroups = nameDrafts.length > 0;
  return (
    <>
      {hasGroups ? (
        <div hidden={!onGroups}>
          <ListingGroupsStep
            products={products.filter((product) => product.model === null)}
            drafts={nameDrafts}
            onChange={(next) => setDrafts([...modelDrafts, ...next])}
            onContinue={() => setOnGroups(false)}
            sellsOnMercadoLivre={stores.some((store) => store.marketplace === "mercado_livre")}
          />
        </div>
      ) : null}
      <div hidden={onGroups} className="space-y-5">
        <ModelVariationPicker
          products={products}
          deselected={deselected}
          onChange={setDeselected}
        />
        {/* The colours and sizes she unmarked are left out of everything the form sends. */}
        <BulkPublishForm
          products={keptProducts(products, deselected)}
          stores={stores}
          start={start}
          groups={confirmedGroups(draftsWithPicks(drafts, deselected))}
          onBack={hasGroups ? () => setOnGroups(true) : null}
          onPublished={onPublished}
        />
      </div>
    </>
  );
}

/** "Bermuda azul, Blusa verde e mais 3": names the selection without listing it all. */
function selectionSummary(products: SellableCatalogProduct[]): string {
  const named = products.slice(0, 2).map((product) => product.title);
  const rest = products.length - named.length;
  if (rest <= 0) {
    return named.join(" e ");
  }
  return `${named.join(", ")} e mais ${rest}`;
}

/**
 * Publishes the selected catalog products to the chosen stores with one price rule, then stays
 * on the batch's progress and result. Closing after a batch went out calls `onBatchDone` (the
 * catalog clears its selection) and the next opening starts on the form again.
 */
export function BulkPublishDialog({
  open,
  onOpenChange,
  onBatchDone,
  products,
  stores,
  start,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onBatchDone?: () => void;
  products: SellableCatalogProduct[];
  stores: PublishStore[];
  start?: BulkPublishStart;
}) {
  const [batch, setBatch] = useState<PublishedBatch | null>(null);
  const eligible = storesForProducts(products, stores);
  const heading = singleModelHeading(products);
  const changeOpen = (next: boolean) => {
    if (!next && batch !== null) {
      setBatch(null);
      onBatchDone?.();
    }
    onOpenChange(next);
  };
  const body =
    batch === null ? (
      <BulkPublishSteps
        products={products}
        stores={eligible}
        start={start}
        onPublished={setBatch}
      />
    ) : (
      <BulkPublishResult batch={batch} onClose={() => changeOpen(false)} />
    );
  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent className="max-h-[90svh] grid-cols-[minmax(0,1fr)] gap-5 overflow-y-auto rounded-[1.75rem] p-5 sm:max-w-md">
        <DialogHeader className="gap-1 pr-8">
          <DialogTitle className="text-xl font-semibold tracking-tight">
            {heading?.title ?? `Publicar ${pluralize(products.length, "produto", "produtos")}`}
          </DialogTitle>
          <DialogDescription className="truncate">
            {heading?.summary ?? selectionSummary(products)}
          </DialogDescription>
        </DialogHeader>
        {/* A batch already out keeps its result even if the stores list changes meanwhile. */}
        {eligible.length === 0 && batch === null ? (
          <NoStores products={products} hasStores={stores.length > 0} />
        ) : (
          open && body
        )}
      </DialogContent>
    </Dialog>
  );
}
