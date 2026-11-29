import { ArrowRightUpIcon, Buildings2Icon, LockIcon } from "@/components/icons/solar";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Icon } from "@/components/icons/icon";
import { SupplierLogo } from "@/components/suppliers/supplier-logo";
import { Button } from "@/components/ui/button";
import { STORES_LOCKED_REASON, useStoresLocked } from "@/components/stores/stores-lock";
import { newStoreBlockCopy, type NewStoreBlock } from "@/features/billing/new-store-block";
import type { MarketplaceOption } from "@/features/stores/stores.functions";
import { useTabProfileLink } from "@/lib/tab-profile";
import { cn } from "@/lib/utils";
import { MarketplaceMark } from "./marketplace-mark";

/** The supplier the shop about to be connected will sell. */
export interface NewStoreSupplier {
  id: string;
  name: string;
  logoUrl: string | null;
  place: string;
}

/**
 * The marketplace signs in with the account already open in the browser and offers no way to
 * pick another one, so connecting a second account starts with leaving the first.
 */
export const OTHER_ACCOUNT_HINT =
  "Para conectar outra conta, saia antes da conta atual no site do marketplace ou use uma janela anônima.";

const DESCRIPTIONS: Readonly<Record<string, string>> = {
  mercado_livre: "Entre com sua conta de vendedor do Mercado Livre.",
  shopee: "Entre com a conta da sua loja na Shopee.",
  tiktok_shop: "Entre com a conta da sua loja no TikTok Shop.",
};

function startUrl(marketplace: string, supplier: NewStoreSupplier): string {
  return `/api/oauth/${marketplace}/start?fornecedor=${supplier.id}`;
}

function StepHeading({ number, title, done }: { number: number; title: string; done: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <span
        aria-hidden="true"
        className={cn(
          "flex size-6 shrink-0 items-center justify-center rounded-full text-footnote font-semibold",
          done ? "bg-brand text-brand-ink" : "bg-muted text-muted-foreground",
        )}
      >
        {number}
      </span>
      <h3 className="text-subhead font-semibold tracking-tight">{title}</h3>
    </div>
  );
}

/** Step one: which supplier the new shop sells, and the way to pick another. */
function SupplierStep({
  supplier,
  onChooseSupplier,
}: {
  supplier: NewStoreSupplier | null;
  onChooseSupplier: () => void;
}) {
  return (
    <div className="space-y-3">
      <StepHeading number={1} title="Fornecedor" done={supplier !== null} />
      <div className="flex items-center gap-3.5 rounded-2xl bg-muted/60 p-3.5">
        {supplier === null ? (
          // No supplier yet: the supplier's icon in a dashed slot, so the empty state reads as
          // "pick one here" instead of a blank square.
          <span
            className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-dashed border-muted-foreground/40 text-muted-foreground max-sm:hidden"
            aria-hidden="true"
          >
            <Icon icon={Buildings2Icon} className="size-5" />
          </span>
        ) : (
          <SupplierLogo name={supplier.name} logoUrl={supplier.logoUrl} />
        )}
        <span className="min-w-0 flex-1">
          <span className="block text-footnote text-muted-foreground">A nova loja vende</span>
          <span className="block font-medium break-words">
            {supplier === null ? "Nenhum fornecedor escolhido" : supplier.name}
          </span>
          {supplier === null ? null : (
            <span className="block truncate text-footnote text-muted-foreground">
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
      </div>
    </div>
  );
}

const TILE = "flex min-h-32 flex-col gap-3 rounded-2xl p-4 ring-1 ring-border ring-inset";

function TileIdentity({
  option,
  note,
  dimmed = false,
}: {
  option: MarketplaceOption;
  note: ReactNode;
  dimmed?: boolean;
}) {
  return (
    <>
      <MarketplaceMark
        marketplace={option.id}
        className={cn("size-10 rounded-xl", dimmed && "opacity-60")}
      />
      <span className="min-w-0 space-y-0.5">
        <span className="block font-medium">{option.label}</span>
        <span className="block text-footnote text-muted-foreground">{note}</span>
      </span>
    </>
  );
}

/** A marketplace the seller can authorize now: the whole tile is the link. */
function ConnectTile({
  option,
  supplier,
}: {
  option: MarketplaceOption;
  supplier: NewStoreSupplier;
}) {
  const withProfile = useTabProfileLink();
  return (
    <li>
      <a
        href={withProfile(startUrl(option.id, supplier))}
        aria-label={`Conectar ${option.label}`}
        className={cn(
          TILE,
          "group h-full bg-card outline-none transition-[box-shadow,background-color] duration-150 hover:bg-muted/40 hover:ring-foreground/20 focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-[0.99] motion-reduce:active:scale-100",
        )}
      >
        <TileIdentity option={option} note={DESCRIPTIONS[option.id]} />
        <span className="mt-auto inline-flex h-9 items-center gap-1.5 self-start rounded-[0.625rem] bg-brand/15 px-3 text-sm font-semibold text-brand-text transition-colors duration-150 group-hover:bg-brand/25 motion-reduce:transition-none">
          <span>Conectar</span>
          <Icon
            icon={ArrowRightUpIcon}
            className="size-4 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 motion-reduce:transition-none"
            aria-hidden="true"
          />
        </span>
      </a>
    </li>
  );
}

/** The same tile without the link: waiting for a supplier, coming soon, or locked for an admin. */
function QuietTile({
  option,
  note,
  locked,
}: {
  option: MarketplaceOption;
  note: string;
  locked?: boolean;
}) {
  return (
    <li
      title={locked === true ? STORES_LOCKED_REASON : undefined}
      className={cn(TILE, "bg-muted/30 text-muted-foreground")}
    >
      <TileIdentity option={option} note={note} dimmed />
      {locked === true ? (
        <Icon icon={LockIcon} className="mt-auto size-4" aria-hidden="true" />
      ) : null}
    </li>
  );
}

function MarketplaceTile({
  option,
  supplier,
}: {
  option: MarketplaceOption;
  supplier: NewStoreSupplier | null;
}) {
  const locked = useStoresLocked();
  if (!option.available) {
    return <QuietTile option={option} note="Em breve" />;
  }
  if (supplier === null) {
    return <QuietTile option={option} note="Escolha o fornecedor primeiro" />;
  }
  if (locked) {
    return <QuietTile option={option} note={STORES_LOCKED_REASON} locked />;
  }
  return <ConnectTile option={option} supplier={supplier} />;
}

/** Step two: the marketplaces, available ones first. */
function MarketplaceStep({
  marketplaces,
  supplier,
}: {
  marketplaces: readonly MarketplaceOption[];
  supplier: NewStoreSupplier | null;
}) {
  const ordered = marketplaces.toSorted(
    (left, right) => Number(right.available) - Number(left.available),
  );
  return (
    <div className="space-y-3">
      <StepHeading number={2} title="Marketplace" done={false} />
      <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3">
        {ordered.map((option) => (
          <MarketplaceTile key={option.id} option={option} supplier={supplier} />
        ))}
      </ul>
      <p className="text-footnote text-muted-foreground">{OTHER_ACCOUNT_HINT}</p>
    </div>
  );
}

/** In place of the steps when the plan holds no new store: the way to the plans. */
function PlanRequired({ block }: { block: NewStoreBlock }) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-muted/60 p-4 sm:flex-row sm:items-center">
      <p className="min-w-0 flex-1 font-medium">{newStoreBlockCopy(block)}</p>
      <Button asChild className="shrink-0">
        <Link to="/assinatura">Ver planos</Link>
      </Button>
    </div>
  );
}

export interface ConnectStoreProps {
  marketplaces: readonly MarketplaceOption[];
  supplier: NewStoreSupplier | null;
  onChooseSupplier: () => void;
  /** Set when the plan holds no new store: the marketplaces give way to the plans. */
  planBlock: NewStoreBlock | null;
}

/** A new store in two steps: the supplier it sells, then the marketplace account to authorize. */
export function ConnectStore({
  marketplaces,
  supplier,
  onChooseSupplier,
  planBlock,
}: ConnectStoreProps) {
  if (planBlock !== null) {
    return <PlanRequired block={planBlock} />;
  }
  return (
    <div className="space-y-6">
      <SupplierStep supplier={supplier} onChooseSupplier={onChooseSupplier} />
      <MarketplaceStep marketplaces={marketplaces} supplier={supplier} />
    </div>
  );
}
