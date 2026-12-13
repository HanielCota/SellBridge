import { useId, useState } from "react";
import type { SellableCatalogProduct } from "@sellbridge/database/repositories";
import { formatCents } from "@sellbridge/shared/money";
import { Icon } from "@/components/icons/icon";
import { AltArrowDownIcon, CheckIcon } from "@/components/icons/solar";
import { cardView } from "@/features/catalog/model-card";
import {
  toggleVariation,
  type VariationRow,
  variationRows,
} from "@/features/catalog/model-variation-picks";
import { cn } from "@/lib/utils";
import { pluralize } from "./bulk-publish-parts";
import { ProductVisual } from "./product-visual";

function OptionChip({
  label,
  soldOut,
  kept,
  onToggle,
}: {
  label: string;
  soldOut: boolean;
  kept: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={kept}
      onClick={onToggle}
      className={cn(
        "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-sm font-medium",
        "transition-[transform,background-color,border-color,color] duration-150 ease-out active:scale-[0.97]",
        "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        kept
          ? "border-foreground bg-foreground/5 text-foreground"
          : "border-dashed border-border text-muted-foreground line-through",
      )}
    >
      {kept ? <Icon icon={CheckIcon} aria-hidden="true" className="size-4" /> : null}
      {label}
      {soldOut ? (
        <span className="font-normal text-muted-foreground no-underline">· sem estoque</span>
      ) : null}
    </button>
  );
}

/** Bags and other grids of colours only read as one line of colour chips. */
function chipGroups(rows: readonly VariationRow[]): { heading: string | null; chips: Chip[] }[] {
  const colorsOnly = rows.every((row) => row.options.every(({ size }) => size === null));
  if (colorsOnly) {
    const chips = rows.flatMap((row) =>
      row.options.map(({ productId, soldOut }) => ({
        productId,
        soldOut,
        label: row.color ?? "Única",
      })),
    );
    return [{ heading: null, chips }];
  }
  return rows.map((row) => ({
    heading: row.color,
    chips: row.options.map(({ productId, size, soldOut }) => ({
      productId,
      soldOut,
      label: size ?? "Única",
    })),
  }));
}

interface Chip {
  productId: string;
  label: string;
  soldOut: boolean;
}

function VariationRows({
  rows,
  deselected,
  onToggle,
}: {
  rows: readonly VariationRow[];
  deselected: ReadonlySet<string>;
  onToggle: (productId: string) => void;
}) {
  return (
    <div className="grid gap-4">
      {chipGroups(rows).map(({ heading, chips }) => (
        <div key={heading ?? "sem-cor"} className="grid gap-2">
          {heading === null ? null : <p className="text-sm font-semibold">{heading}</p>}
          <div className="flex flex-wrap gap-2">
            {chips.map(({ productId, label, soldOut }) => (
              <OptionChip
                key={productId}
                label={label}
                soldOut={soldOut}
                kept={!deselected.has(productId)}
                onToggle={() => onToggle(productId)}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function costWords(model: NonNullable<SellableCatalogProduct["model"]>): string {
  const cost = formatCents(model.minCostCents);
  return model.minCostCents === model.maxCostCents ? `Custo ${cost}` : `Custo a partir de ${cost}`;
}

function ModelCardHeader({
  members,
  keptCount,
  open,
  panelId,
  onToggleOpen,
}: {
  members: readonly SellableCatalogProduct[];
  keptCount: number;
  open: boolean;
  panelId: string;
  onToggleOpen: () => void;
}) {
  const [first] = members;
  if (first?.model == null) {
    return null;
  }
  const view = cardView(first);
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={panelId}
      onClick={onToggleOpen}
      className="flex w-full items-start gap-3 p-3.5 text-left focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-none"
    >
      <ProductVisual
        imageUrl={view.imageUrl}
        title={view.title}
        categoryName={null}
        compact
        className="size-16 shrink-0 rounded-2xl"
      />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="text-sm leading-snug font-semibold break-words">{view.title}</span>
        <span className="text-sm text-muted-foreground">{view.options}</span>
        <span className="text-sm text-muted-foreground">{costWords(first.model)}</span>
        <span className="text-sm text-muted-foreground">
          Estoque total {first.model.stock.toLocaleString("pt-BR")}
        </span>
        <span className="text-sm font-medium text-foreground">
          {keptCount === members.length
            ? "Todas as opções vão no anúncio"
            : `${keptCount} de ${pluralize(members.length, "opção vai", "opções vão")} no anúncio`}
        </span>
        <span className="inline-flex min-h-6 items-center gap-1 pt-1 text-sm font-medium text-primary">
          {open ? "Fechar" : "Escolher cores e tamanhos"}
          <Icon
            icon={AltArrowDownIcon}
            aria-hidden="true"
            className={cn(
              "size-4 transition-transform duration-200 ease-out",
              open && "rotate-180",
            )}
          />
        </span>
      </span>
    </button>
  );
}

/** One model card: the header opens the colours and sizes she marks for the listing. */
function ModelVariationCard({
  members,
  deselected,
  onChange,
}: {
  members: readonly SellableCatalogProduct[];
  deselected: ReadonlySet<string>;
  onChange: (deselected: ReadonlySet<string>) => void;
}) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [refused, setRefused] = useState(false);
  const memberIds = members.map((member) => member.id);
  const keptCount = memberIds.filter((id) => !deselected.has(id)).length;
  const toggle = (productId: string) => {
    const result = toggleVariation(deselected, productId, memberIds);
    setRefused(result.refused);
    if (!result.refused) {
      onChange(result.deselected);
    }
  };
  return (
    // The same inset grey block as the window's other groups (stores, price), edge to edge.
    <section className="overflow-hidden rounded-2xl bg-muted/60">
      <ModelCardHeader
        members={members}
        keptCount={keptCount}
        open={open}
        panelId={panelId}
        onToggleOpen={() => setOpen((previous) => !previous)}
      />
      <div id={panelId} hidden={!open} className="grid gap-3 border-t border-border p-3.5">
        <p className="text-sm text-muted-foreground">
          Toque para tirar ou voltar uma opção. Só as marcadas vão para o anúncio.
        </p>
        <VariationRows rows={variationRows(members)} deselected={deselected} onToggle={toggle} />
        <p className="text-sm text-muted-foreground">
          Sem estoque: no Mercado Livre fica de fora; na Shopee aparece como esgotada. Na Shopee,
          para incluir outra cor ou tamanho depois, é preciso apagar o anúncio e publicar de novo.
        </p>
        <p aria-live="polite" className="text-sm font-medium text-destructive">
          {refused ? "Deixe pelo menos uma cor ou tamanho marcado para publicar." : ""}
        </p>
      </div>
    </section>
  );
}

function membersByModel(
  products: readonly SellableCatalogProduct[],
): (readonly SellableCatalogProduct[])[] {
  const byModel = new Map<string, SellableCatalogProduct[]>();
  for (const product of products) {
    if (product.model === null) {
      continue;
    }
    const members = byModel.get(product.model.id) ?? [];
    members.push(product);
    byModel.set(product.model.id, members);
  }
  return [...byModel.values()];
}

/**
 * The model cards of the batch, each opening its colours and sizes as chips (decision of
 * 11/12/2026): only the marked ones are published. Nothing renders without a model card.
 */
export function ModelVariationPicker({
  products,
  deselected,
  onChange,
}: {
  products: readonly SellableCatalogProduct[];
  deselected: ReadonlySet<string>;
  onChange: (deselected: ReadonlySet<string>) => void;
}) {
  const models = membersByModel(products);
  if (models.length === 0) {
    return null;
  }
  return (
    <div className="grid gap-3">
      <h3 className="text-base font-semibold">Cores e tamanhos</h3>
      {models.map((members) => (
        <ModelVariationCard
          key={members[0]?.model?.id}
          members={members}
          deselected={deselected}
          onChange={onChange}
        />
      ))}
    </div>
  );
}
