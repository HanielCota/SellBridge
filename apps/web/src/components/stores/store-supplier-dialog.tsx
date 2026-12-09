import { AddIcon, DangerTriangleIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { type PickableSupplier, SupplierPicker } from "@/components/onboarding/supplier-picker";
import { SupplierLogo } from "@/components/suppliers/supplier-logo";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import type { StoreSupplierRemovalPreview } from "@sellbridge/database/repositories";
import {
  addStoreSupplierFn,
  previewStoreSupplierRemovalFn,
  removeStoreSupplierFn,
} from "@/features/stores/store-suppliers.functions";
import { errorMessage } from "@/lib/errors";

/** A supplier as the stores page shows it. */
export interface StoreSupplierOption {
  id: string;
  name: string;
  niche: string;
  city: string;
  state: string;
  logoUrl: string | null;
  active: boolean;
}

/** A connected shop whose suppliers are being managed. */
export interface StoreSuppliersTarget {
  storeId: string;
  storeName: string;
  /** The suppliers the shop sells, oldest first; known ones only. */
  suppliers: readonly StoreSupplierOption[];
}

/** A shop and one supplier, the input of every change the dialog makes. */
export interface StoreSupplierChange {
  storeConnectionId: string;
  supplierId: string;
}

/** How the dialog changes a shop's suppliers: the seller's own calls, or the team's for a customer. */
export interface StoreSupplierActions {
  add: (change: StoreSupplierChange) => Promise<unknown>;
  remove: (change: StoreSupplierChange) => Promise<unknown>;
  previewRemoval: (change: StoreSupplierChange) => Promise<StoreSupplierRemovalPreview>;
  /** Refreshes the screens that show the shop's suppliers. */
  refresh: () => Promise<unknown>;
  /** The query key root the removal preview lives under, so `refresh` drops it too. */
  previewKey: string;
  /** Who can reactivate the paused listings, after the removal note's "Nada é apagado:". */
  reactivateNote: string;
  /** Opens the catalog of a shop that just got its first supplier; null where it does not apply. */
  catalogLink: ((storeId: string) => void) | null;
}

type DialogView =
  { kind: "list" } | { kind: "add" } | { kind: "remove"; supplier: StoreSupplierOption };

const FOOTER_CLASS = "sticky -bottom-5 -mx-5 -mb-5 border-t border-border bg-card px-5 py-3";

function countLabel(count: number, one: string, many: string): string {
  return count === 1 ? `1 ${one}` : `${count.toLocaleString("pt-BR")} ${many}`;
}

export function useInvalidateStores() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["stores"] }),
      queryClient.invalidateQueries({ queryKey: ["setup-progress"] }),
      queryClient.invalidateQueries({ queryKey: ["listings"] }),
    ]);
}

/** The seller managing the suppliers of their own shops. */
export function useSellerSupplierActions(): StoreSupplierActions {
  const invalidate = useInvalidateStores();
  const navigate = useNavigate();
  return {
    add: (change) => addStoreSupplierFn({ data: change }),
    remove: (change) => removeStoreSupplierFn({ data: change }),
    previewRemoval: (change) => previewStoreSupplierRemovalFn({ data: change }),
    refresh: invalidate,
    previewKey: "stores",
    reactivateNote: "se você adicionar o fornecedor de novo, pode reativar os anúncios.",
    catalogLink: (storeId) => void navigate({ to: "/catalogo", search: { store: storeId } }),
  };
}

function MutationError({ error }: { error: Error | null }) {
  if (error === null) {
    return null;
  }
  return (
    <p role="alert" className="text-sm text-destructive">
      {errorMessage(error)}
    </p>
  );
}

function SupplierRow({
  supplier,
  canRemove,
  onRemove,
}: {
  supplier: StoreSupplierOption;
  canRemove: boolean;
  onRemove: () => void;
}) {
  return (
    <li className="flex items-center gap-3 py-3">
      <SupplierLogo name={supplier.name} logoUrl={supplier.logoUrl} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium text-foreground">{supplier.name}</p>
        <p className="truncate text-sm text-muted-foreground">
          {supplier.niche} · {supplier.city} - {supplier.state}
          {supplier.active ? null : " · fornecedor inativo"}
        </p>
      </div>
      {canRemove ? (
        <Button type="button" variant="outline" size="sm" onClick={onRemove}>
          Tirar<span className="sr-only"> {supplier.name}</span>
        </Button>
      ) : null}
    </li>
  );
}

function SupplierListView({
  target,
  onAdd,
  onRemove,
  onClose,
}: {
  target: StoreSuppliersTarget;
  onAdd: () => void;
  onRemove: (supplier: StoreSupplierOption) => void;
  onClose: () => void;
}) {
  const canRemove = target.suppliers.length > 1;
  return (
    <>
      <DialogHeader>
        <DialogTitle>Fornecedores de {target.storeName}</DialogTitle>
        <DialogDescription>
          A loja vende os produtos destes fornecedores. Cada um envia os próprios produtos ao
          comprador.
        </DialogDescription>
      </DialogHeader>
      <ul aria-label={`Fornecedores de ${target.storeName}`} className="divide-y">
        {target.suppliers.map((supplier) => (
          <SupplierRow
            key={supplier.id}
            supplier={supplier}
            canRemove={canRemove}
            onRemove={() => onRemove(supplier)}
          />
        ))}
      </ul>
      {canRemove ? null : (
        <p className="text-sm leading-relaxed text-muted-foreground">
          Para tirar este fornecedor, adicione outro antes: a loja precisa vender pelo menos um.
        </p>
      )}
      <DialogFooter className={FOOTER_CLASS}>
        <Button type="button" variant="ghost" onClick={onClose}>
          Pronto
        </Button>
        <Button type="button" onClick={onAdd}>
          <Icon icon={AddIcon} weight="bold" aria-hidden="true" />
          Adicionar fornecedor
        </Button>
      </DialogFooter>
    </>
  );
}

function useAddSupplier(
  target: StoreSuppliersTarget,
  actions: StoreSupplierActions,
  onDone: () => void,
) {
  return useMutation({
    mutationFn: (supplier: PickableSupplier) =>
      actions.add({ storeConnectionId: target.storeId, supplierId: supplier.id }),
    onSuccess: async (_result, supplier) => {
      const isFirst = target.suppliers.length === 0;
      await actions.refresh();
      // The shop's first supplier ends the setup of a new shop: what comes next is publishing.
      toast.success(
        `${supplier.name} adicionado a ${target.storeName}`,
        isFirst && actions.catalogLink !== null
          ? {
              description: "Agora escolha os produtos dele para publicar nesta loja.",
              action: {
                label: "Abrir catálogo",
                onClick: () => actions.catalogLink?.(target.storeId),
              },
            }
          : undefined,
      );
      onDone();
    },
  });
}

function addHint(picked: PickableSupplier | null, alreadySold: boolean): string | null {
  if (picked === null) {
    return "Escolha um fornecedor na lista para continuar.";
  }
  if (alreadySold) {
    return `${picked.name} já é fornecedor desta loja.`;
  }
  return null;
}

function AddSupplierView({
  target,
  actions,
  onBack,
  onDone,
}: {
  target: StoreSuppliersTarget;
  actions: StoreSupplierActions;
  onBack: () => void;
  onDone: () => void;
}) {
  const [picked, setPicked] = useState<PickableSupplier | null>(null);
  const mutation = useAddSupplier(target, actions, onDone);
  const isFirst = target.suppliers.length === 0;
  const alreadySold =
    picked !== null && target.suppliers.some((supplier) => supplier.id === picked.id);
  const hint = addHint(picked, alreadySold);
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {isFirst
            ? `Escolha o fornecedor de ${target.storeName}`
            : `Adicionar fornecedor a ${target.storeName}`}
        </DialogTitle>
        <DialogDescription>
          {isFirst
            ? "É ele quem envia os pedidos desta loja aos compradores. Você pode trocar ou adicionar outro depois."
            : "Os produtos dele passam a poder ser publicados nesta loja. Os anúncios que a loja já tem continuam iguais."}
        </DialogDescription>
      </DialogHeader>
      <SupplierPicker value={picked?.id ?? null} onChange={setPicked} />
      <MutationError error={mutation.error} />
      <DialogFooter className={`${FOOTER_CLASS} sm:items-center`}>
        {hint === null ? null : (
          <p aria-live="polite" className="text-sm text-muted-foreground sm:mr-auto">
            {hint}
          </p>
        )}
        <Button type="button" variant="ghost" onClick={onBack}>
          {isFirst ? "Escolher depois" : "Voltar"}
        </Button>
        <Button
          type="button"
          disabled={hint !== null || mutation.isPending}
          onClick={() => {
            if (picked !== null) {
              mutation.mutate(picked);
            }
          }}
        >
          {addButtonLabel(isFirst, mutation.isPending)}
        </Button>
      </DialogFooter>
    </>
  );
}

function addButtonLabel(isFirst: boolean, isPending: boolean): string {
  if (isFirst) {
    return isPending ? "Salvando…" : "Usar este fornecedor";
  }
  return isPending ? "Adicionando…" : "Adicionar fornecedor";
}

function listingsConsequence({ livePaused, queuedStopped }: StoreSupplierRemovalPreview) {
  const parts = [
    livePaused > 0
      ? countLabel(livePaused, "anúncio no ar será pausado", "anúncios no ar serão pausados")
      : null,
    queuedStopped > 0
      ? countLabel(
          queuedStopped,
          "publicação na fila será interrompida",
          "publicações na fila serão interrompidas",
        )
      : null,
  ].filter((part) => part !== null);
  return parts.length === 0 ? null : parts.join(" e ");
}

function ordersConsequence(openOrders: number, supplierName: string): string | null {
  if (openOrders === 0) {
    return null;
  }
  const orders =
    openOrders === 1
      ? "1 pedido com produtos dele ainda não saiu"
      : `${openOrders.toLocaleString("pt-BR")} pedidos com produtos dele ainda não saíram`;
  return `${orders}: ${supplierName} continua enviando. Deixe o endereço de coleta dele na loja do marketplace até esses pedidos saírem.`;
}

/** What removing the supplier does to the shop's publications and orders, before confirming. */
function RemovalImpact({
  change,
  supplierName,
  actions,
}: {
  change: StoreSupplierChange;
  supplierName: string;
  actions: StoreSupplierActions;
}) {
  const query = useQuery({
    queryKey: [actions.previewKey, "supplier-removal-preview", change],
    queryFn: () => actions.previewRemoval(change),
    staleTime: 0,
  });
  if (query.isPending) {
    return <Skeleton className="h-12 rounded-2xl" />;
  }
  if (query.isError) {
    return <p className="text-sm text-destructive">{errorMessage(query.error)}</p>;
  }
  const listings = listingsConsequence(query.data);
  const orders = ordersConsequence(query.data.openOrders, supplierName);
  if (listings === null && orders === null) {
    return (
      <p className="rounded-2xl bg-muted/60 px-4 py-3 text-sm text-muted-foreground">
        Nenhum anúncio nem pedido desta loja é afetado.
      </p>
    );
  }
  return (
    <div
      aria-live="polite"
      className="flex gap-3 rounded-2xl bg-amber-500/10 px-4 py-3 text-sm leading-relaxed text-amber-800 dark:text-amber-300"
    >
      <Icon icon={DangerTriangleIcon} className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div className="space-y-2">
        {listings === null ? null : (
          <p>
            {listings}. Nada é apagado: {actions.reactivateNote}
          </p>
        )}
        {orders === null ? null : <p>{orders}</p>}
      </div>
    </div>
  );
}

function useRemoveSupplier(
  target: StoreSuppliersTarget,
  supplier: StoreSupplierOption,
  actions: StoreSupplierActions,
  onDone: () => void,
) {
  return useMutation({
    mutationFn: () =>
      actions.remove({ storeConnectionId: target.storeId, supplierId: supplier.id }),
    onSuccess: async () => {
      await actions.refresh();
      toast.success(`${supplier.name} não é mais fornecedor de ${target.storeName}`);
      onDone();
    },
  });
}

function RemoveSupplierView({
  target,
  supplier,
  actions,
  onBack,
}: {
  target: StoreSuppliersTarget;
  supplier: StoreSupplierOption;
  actions: StoreSupplierActions;
  onBack: () => void;
}) {
  const mutation = useRemoveSupplier(target, supplier, actions, onBack);
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          Tirar {supplier.name} de {target.storeName}
        </DialogTitle>
        <DialogDescription>
          A loja deixa de vender os produtos deste fornecedor. Os outros fornecedores continuam
          iguais.
        </DialogDescription>
      </DialogHeader>
      <RemovalImpact
        change={{ storeConnectionId: target.storeId, supplierId: supplier.id }}
        supplierName={supplier.name}
        actions={actions}
      />
      <MutationError error={mutation.error} />
      <DialogFooter className={FOOTER_CLASS}>
        <Button type="button" variant="ghost" onClick={onBack}>
          Voltar
        </Button>
        <Button
          type="button"
          variant="destructive"
          disabled={mutation.isPending}
          onClick={() => mutation.mutate()}
        >
          {mutation.isPending ? "Tirando…" : "Tirar fornecedor"}
        </Button>
      </DialogFooter>
    </>
  );
}

function SupplierDialogBody({
  target,
  actions,
  onClose,
}: {
  target: StoreSuppliersTarget;
  actions: StoreSupplierActions;
  onClose: () => void;
}) {
  const isPending = target.suppliers.length === 0;
  const [view, setView] = useState<DialogView>(isPending ? { kind: "add" } : { kind: "list" });
  const showList = () => setView({ kind: "list" });
  if (view.kind === "remove") {
    return (
      <RemoveSupplierView
        target={target}
        supplier={view.supplier}
        actions={actions}
        onBack={showList}
      />
    );
  }
  if (view.kind === "add") {
    return (
      <AddSupplierView
        target={target}
        actions={actions}
        onBack={isPending ? onClose : showList}
        // A new store's first supplier ends the dialog: the toast points to the catalog next.
        onDone={isPending ? onClose : showList}
      />
    );
  }
  return (
    <SupplierListView
      target={target}
      onAdd={() => setView({ kind: "add" })}
      onRemove={(supplier) => setView({ kind: "remove", supplier })}
      onClose={onClose}
    />
  );
}

/**
 * Lists, adds and removes the suppliers a shop sells; open while `target` is set. A shop with no
 * supplier yet opens straight on the picker. The seller and the team share it through `actions`.
 */
export function StoreSupplierDialog({
  target,
  actions,
  onClose,
}: {
  target: StoreSuppliersTarget | null;
  actions: StoreSupplierActions;
  onClose: () => void;
}) {
  return (
    <Dialog open={target !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[90svh] grid-cols-[minmax(0,1fr)] gap-5 overflow-y-auto rounded-[1.75rem] p-5 sm:max-w-2xl">
        {target === null ? null : (
          <SupplierDialogBody
            key={target.storeId}
            target={target}
            actions={actions}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
