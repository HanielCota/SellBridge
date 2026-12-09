import { ArrowRightUpIcon } from "@/components/icons/solar";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Icon } from "@/components/icons/icon";
import { Button } from "@/components/ui/button";
import { newStoreBlockCopy, type NewStoreBlock } from "@/features/billing/new-store-block";
import type { MarketplaceOption } from "@/features/stores/stores.functions";
import { useTabProfileLink } from "@/lib/tab-profile";
import { cn } from "@/lib/utils";
import { MarketplaceMark } from "./marketplace-mark";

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

/**
 * The supplier is chosen after the shop is connected; it rides along only when the reseller already
 * picked one (a supplier's invitation link, or the onboarding choice of an older account).
 */
function startUrl(marketplace: string, supplierId: string | null): string {
  const base = `/api/oauth/${marketplace}/start`;
  return supplierId === null ? base : `${base}?fornecedor=${supplierId}`;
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
  supplierId,
}: {
  option: MarketplaceOption;
  supplierId: string | null;
}) {
  const withProfile = useTabProfileLink();
  return (
    <li
      className={cn(
        TILE,
        "group relative h-full bg-card transition-[box-shadow,background-color] duration-150 hover:bg-muted/40 hover:ring-foreground/20 has-[a:focus-visible]:ring-3 has-[a:focus-visible]:ring-ring/50 has-[a:active]:scale-[0.99] motion-reduce:has-[a:active]:scale-100",
      )}
    >
      <TileIdentity option={option} note={DESCRIPTIONS[option.id]} />
      {/* The link's area covers the whole tile; its name keeps the visible "Conectar" first. */}
      <a
        href={withProfile(startUrl(option.id, supplierId))}
        className="mt-auto inline-flex h-9 items-center gap-1.5 self-start rounded-[0.625rem] bg-brand/15 px-3 text-sm font-semibold text-brand-text outline-none transition-colors duration-150 after:absolute after:inset-0 after:rounded-2xl group-hover:bg-brand/25 motion-reduce:transition-none"
      >
        <span>Conectar</span>
        <span className="sr-only"> {option.label}</span>
        <Icon
          icon={ArrowRightUpIcon}
          className="size-4 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 motion-reduce:transition-none"
          aria-hidden="true"
        />
      </a>
    </li>
  );
}

/** The same tile without the link: coming soon. */
function QuietTile({ option, note }: { option: MarketplaceOption; note: string }) {
  return (
    <li className={cn(TILE, "bg-muted/30 text-muted-foreground")}>
      <TileIdentity option={option} note={note} dimmed />
    </li>
  );
}

function MarketplaceTile({
  option,
  supplierId,
}: {
  option: MarketplaceOption;
  supplierId: string | null;
}) {
  if (!option.available) {
    return <QuietTile option={option} note="Em breve" />;
  }
  return <ConnectTile option={option} supplierId={supplierId} />;
}

/** The marketplaces, available ones first. */
function MarketplaceTiles({
  marketplaces,
  supplierId,
}: {
  marketplaces: readonly MarketplaceOption[];
  supplierId: string | null;
}) {
  const ordered = marketplaces.toSorted(
    (left, right) => Number(right.available) - Number(left.available),
  );
  return (
    <div className="space-y-3">
      <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3">
        {ordered.map((option) => (
          <MarketplaceTile key={option.id} option={option} supplierId={supplierId} />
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
  /** A supplier the reseller already picked, carried to the new shop; null to choose it after. */
  supplierId: string | null;
  /** Set when the plan holds no new store: the marketplaces give way to the plans. */
  planBlock: NewStoreBlock | null;
}

/** A new store: the marketplace account to authorize. Its supplier is chosen once it is connected. */
export function ConnectStore({ marketplaces, supplierId, planBlock }: ConnectStoreProps) {
  if (planBlock !== null) {
    return <PlanRequired block={planBlock} />;
  }
  return <MarketplaceTiles marketplaces={marketplaces} supplierId={supplierId} />;
}
