import { ArrowRight02Icon } from "@hugeicons/core-free-icons";
import { Icon } from "@/components/icons/icon";
import { Link } from "@tanstack/react-router";
import { SupplierLogo } from "@/components/suppliers/supplier-logo";
import { Button } from "@/components/ui/button";
import { STORES_LOCKED_REASON, useStoresLocked } from "@/components/stores/stores-lock";
import { newStoreBlockCopy, type NewStoreBlock } from "@/features/billing/new-store-block";
import type { MarketplaceOption } from "@/features/stores/stores.functions";
import { GroupedList, MarkSlot } from "./grouped-list";
import { MarketplaceMark } from "./marketplace-mark";
import { useTabProfileLink } from "@/lib/tab-profile";

/** The supplier the shop about to be connected will sell. */
export interface NewStoreSupplier {
  id: string;
  name: string;
  logoUrl: string | null;
  place: string;
}

function startUrl(marketplace: string, supplier: NewStoreSupplier | null): string {
  const path = `/api/oauth/${marketplace}/start`;
  return supplier === null ? path : `${path}?fornecedor=${supplier.id}`;
}

const DESCRIPTIONS: Record<string, string> = {
  mercado_livre: "Entre com sua conta de vendedor do Mercado Livre.",
  shopee: "Entre com a conta da sua loja na Shopee.",
  tiktok_shop: "Entre com a conta da sua loja no TikTok Shop.",
};

/**
 * The marketplace signs in with the account already open in the browser and offers no way to
 * pick another one, so connecting a second account starts with leaving the first.
 */
export const OTHER_ACCOUNT_HINT =
  "Vai conectar outra conta? Antes, saia da conta atual no site do marketplace (ou use uma janela anônima). O marketplace entra sozinho com a conta que já está aberta no navegador.";

function AvailableOption({
  option,
  supplier,
}: {
  option: MarketplaceOption;
  supplier: NewStoreSupplier | null;
}) {
  const locked = useStoresLocked();
  const withProfile = useTabProfileLink();
  if (supplier === null) {
    return <WaitingOption option={option} />;
  }
  if (locked) {
    return <LockedOption option={option} />;
  }
  return (
    <li>
      <a
        href={withProfile(startUrl(option.id, supplier))}
        aria-label={`Conectar ${option.label}`}
        className="group flex items-center gap-4 px-5 py-3.5 transition-colors outline-none hover:bg-foreground/[0.03] focus-visible:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset active:bg-foreground/[0.06]"
      >
        <MarkSlot>
          <MarketplaceMark marketplace={option.id} className="size-10" />
        </MarkSlot>
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 block font-medium break-words">{option.label}</span>
          <span className="hidden truncate text-sm text-muted-foreground sm:block">
            {DESCRIPTIONS[option.id]}
          </span>
        </span>
        <span className="flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-full bg-primary px-3.5 text-footnote font-semibold text-primary-foreground transition-transform group-active:scale-95">
          <span>Conectar</span>
          <Icon icon={ArrowRight02Icon} className="size-3.5" aria-hidden="true" />
        </span>
      </a>
    </li>
  );
}

/** Ready to connect once the seller picks the supplier the shop will sell. */
/** The same row, without the link, while an admin uses the customer's account. */
function LockedOption({ option }: { option: MarketplaceOption }) {
  return (
    <li title={STORES_LOCKED_REASON} className="flex items-center gap-4 px-5 py-3.5 opacity-60">
      <MarkSlot>
        <MarketplaceMark marketplace={option.id} className="size-10" />
      </MarkSlot>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{option.label}</span>
        <span className="block truncate text-sm text-muted-foreground">{STORES_LOCKED_REASON}</span>
      </span>
    </li>
  );
}

function WaitingOption({ option }: { option: MarketplaceOption }) {
  return (
    <li className="flex items-center gap-4 px-5 py-3.5 text-muted-foreground">
      <MarkSlot>
        <MarketplaceMark marketplace={option.id} className="size-10 opacity-60" />
      </MarkSlot>
      <span className="min-w-0 flex-1 truncate font-medium">{option.label}</span>
      <span className="shrink-0 text-footnote">Escolha o fornecedor</span>
    </li>
  );
}

/** The first row: which supplier the new shop sells, and the way to pick another. */
function SupplierRow({
  supplier,
  onChooseSupplier,
}: {
  supplier: NewStoreSupplier | null;
  onChooseSupplier: () => void;
}) {
  return (
    <li className="flex items-center gap-4 px-5 py-3.5">
      <MarkSlot>
        {supplier === null ? (
          <span className="size-11 rounded-lg bg-muted" aria-hidden="true" />
        ) : (
          <SupplierLogo name={supplier.name} logoUrl={supplier.logoUrl} />
        )}
      </MarkSlot>
      <span className="min-w-0 flex-1">
        <span className="block text-footnote text-muted-foreground">A nova loja vende</span>
        <span className="line-clamp-2 block font-medium break-words">
          {supplier === null ? "Nenhum fornecedor escolhido" : supplier.name}
        </span>
        {supplier === null ? null : (
          <span className="hidden truncate text-sm text-muted-foreground sm:block">
            {supplier.place}
          </span>
        )}
      </span>
      <Button
        type="button"
        size="sm"
        variant={supplier === null ? "default" : "outline"}
        onClick={onChooseSupplier}
        className="shrink-0"
      >
        {supplier === null ? "Escolher" : "Trocar"}
      </Button>
    </li>
  );
}

function ComingSoonOption({ option }: { option: MarketplaceOption }) {
  return (
    <li className="flex items-center gap-4 px-5 py-3.5">
      <MarkSlot>
        <MarketplaceMark marketplace={option.id} className="size-10" />
      </MarkSlot>
      <span className="min-w-0 flex-1 font-medium">{option.label}</span>
      <span className="shrink-0 text-footnote text-muted-foreground">Em breve</span>
    </li>
  );
}

/** In place of the marketplaces when the plan holds no new store: the way to the plans. */
function PlanRequiredRow({ block }: { block: NewStoreBlock }) {
  return (
    <li className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center">
      <p className="min-w-0 flex-1 font-medium">{newStoreBlockCopy(block)}</p>
      <Button asChild className="h-11 shrink-0 sm:h-9">
        <Link to="/assinatura">Ver planos</Link>
      </Button>
    </li>
  );
}

/**
 * Own-only stores connect without a supplier. Other new stores require a selected supplier.
 */
export function AddStore({
  marketplaces,
  supplier,
  onChooseSupplier,
  planBlock = null,
}: {
  marketplaces: MarketplaceOption[];
  supplier: NewStoreSupplier | null;
  onChooseSupplier: () => void;
  planBlock?: NewStoreBlock | null;
}) {
  if (planBlock !== null) {
    return (
      <GroupedList>
        <PlanRequiredRow block={planBlock} />
      </GroupedList>
    );
  }
  const available = marketplaces.filter((option) => option.available);
  const comingSoon = marketplaces.filter((option) => !option.available);
  return (
    <div className="space-y-3">
      <GroupedList>
        <SupplierRow supplier={supplier} onChooseSupplier={onChooseSupplier} />
        {available.map((option) => (
          <AvailableOption key={option.id} option={option} supplier={supplier} />
        ))}
        {comingSoon.map((option) => (
          <ComingSoonOption key={option.id} option={option} />
        ))}
      </GroupedList>
      <p className="px-1 text-footnote text-muted-foreground">{OTHER_ACCOUNT_HINT}</p>
    </div>
  );
}
