import { useState } from "react";
import type { SellableCatalogProduct } from "@sellbridge/database/repositories";
import { MAX_GRID_OPTION_LENGTH } from "@sellbridge/shared/product-grid";
import { LISTING_TITLE_MAX_LENGTH } from "@sellbridge/shared/schemas";
import { TextField } from "@/components/form/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  type GroupDraft,
  type GroupDraftProduct,
  groupDraftProblems,
  groupHasSizes,
} from "@/features/catalog/bulk-group-drafts";
import { cn } from "@/lib/utils";
import { pluralize } from "./bulk-publish-parts";
import { ProductVisual } from "./product-visual";

/** Problems announced as they appear; the list exists empty so screen readers hear them. */
function ProblemList({ id, problems }: { id: string; problems: readonly string[] }) {
  return (
    <ul id={id} className="grid gap-1 text-sm text-destructive empty:hidden" aria-live="polite">
      {problems.map((problem) => (
        <li key={problem}>{problem}</li>
      ))}
    </ul>
  );
}

function distinctNames(values: readonly string[]): string[] {
  const byKey = new Map<string, string>();
  for (const value of values) {
    const trimmed = value.trim();
    if (trimmed !== "" && !byKey.has(trimmed.toLowerCase())) {
      byKey.set(trimmed.toLowerCase(), trimmed);
    }
  }
  return [...byKey.values()];
}

/** "Cor: Rosa Bebê, Preta · Tamanho: 30/31, 32/33": what the buyer will choose from. */
function OptionsSummary({ products }: { products: readonly GroupDraftProduct[] }) {
  const kept = products.filter((product) => product.checked);
  const colors = distinctNames(kept.map((product) => product.color));
  const sizes = distinctNames(kept.map((product) => product.size));
  return (
    <p className="text-sm text-muted-foreground">
      O comprador escolhe{" "}
      {colors.length > 0 ? (
        <>
          <span className="font-medium text-foreground">Cor</span> ({colors.join(", ")})
        </>
      ) : null}
      {colors.length > 0 && sizes.length > 0 ? " e " : null}
      {sizes.length > 0 ? (
        <>
          <span className="font-medium text-foreground">Tamanho</span> ({sizes.join(", ")})
        </>
      ) : null}
    </p>
  );
}

function ProductHeader({
  id,
  product,
  checked,
  onCheck,
}: {
  id: string;
  product: SellableCatalogProduct;
  checked: boolean;
  onCheck: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start gap-3">
      <Checkbox
        id={id}
        className="mt-3"
        checked={checked}
        onCheckedChange={(next) => onCheck(next === true)}
      />
      <ProductVisual
        imageUrl={product.imageUrl}
        title={product.title}
        categoryName={null}
        compact
        className="size-12 shrink-0 rounded-lg"
      />
      <div className="min-w-0 flex-1 space-y-1">
        {/* The whole name: the colour and size at its end are what tell the products apart. */}
        <Label htmlFor={id} className="text-sm leading-snug font-medium break-words">
          {product.title}
        </Label>
        <p className="text-footnote text-muted-foreground">
          {checked ? "Neste anúncio" : "Sai num anúncio próprio"}
        </p>
      </div>
    </div>
  );
}

function OptionFields({
  id,
  entry,
  showSize,
  onChange,
}: {
  id: string;
  entry: GroupDraftProduct;
  showSize: boolean;
  onChange: (change: Partial<GroupDraftProduct>) => void;
}) {
  return (
    <div className={cn("grid items-start gap-3", showSize && "grid-cols-[minmax(0,1fr)_6.5rem]")}>
      <TextField
        id={`${id}-color`}
        label="Cor"
        value={entry.color}
        errors={[]}
        placeholder="Ex.: Preta"
        maxLength={MAX_GRID_OPTION_LENGTH}
        onValueChange={(color) => onChange({ color })}
      />
      {showSize ? (
        <TextField
          id={`${id}-size`}
          label="Tamanho"
          value={entry.size}
          errors={[]}
          placeholder="Ex.: M ou 38"
          maxLength={MAX_GRID_OPTION_LENGTH}
          onValueChange={(size) => onChange({ size })}
        />
      ) : null}
    </div>
  );
}

function GroupProductRow({
  id,
  product,
  entry,
  showSize,
  problems,
  onChange,
}: {
  id: string;
  product: SellableCatalogProduct;
  entry: GroupDraftProduct;
  showSize: boolean;
  problems: readonly string[];
  onChange: (change: Partial<GroupDraftProduct>) => void;
}) {
  return (
    <li
      className={cn(
        "grid gap-3 rounded-2xl border p-3",
        entry.checked ? "border-border bg-card" : "border-dashed border-border",
        entry.checked && problems.length > 0 && "border-destructive/60",
      )}
    >
      <ProductHeader
        id={`${id}-checked`}
        product={product}
        checked={entry.checked}
        onCheck={(checked) => onChange({ checked })}
      />
      {entry.checked ? (
        <OptionFields id={id} entry={entry} showSize={showSize} onChange={onChange} />
      ) : null}
      <ProblemList id={`${id}-problems`} problems={entry.checked ? problems : []} />
    </li>
  );
}

/** Bags and other products without sizes never see an empty "Tamanho"; this opens it. */
function OpenSizesButton({ onOpen }: { onOpen: () => void }) {
  return (
    <Button type="button" variant="link" className="h-11 w-fit px-0" onClick={onOpen}>
      Este produto tem tamanhos?
    </Button>
  );
}

/** The name, what the buyer chooses from and each product of a listing she keeps joined. */
function JoinedGroupBody({
  id,
  draft,
  products,
  onChange,
}: {
  id: string;
  draft: GroupDraft;
  products: ReadonlyMap<string, SellableCatalogProduct>;
  onChange: (next: GroupDraft) => void;
}) {
  const problems = groupDraftProblems(draft, products);
  // Opened once, it stays open: a size she typed is never hidden from her.
  const [sizesOpen, setSizesOpen] = useState(() => groupHasSizes(draft.products));
  const changeProduct = (productId: string, change: Partial<GroupDraftProduct>) =>
    onChange({
      ...draft,
      products: draft.products.map((entry) =>
        entry.productId === productId ? { ...entry, ...change } : entry,
      ),
    });
  return (
    <>
      <TextField
        id={`${id}-title`}
        label="Nome do anúncio"
        value={draft.title}
        errors={[]}
        maxLength={LISTING_TITLE_MAX_LENGTH}
        onValueChange={(title) => onChange({ ...draft, title })}
      />
      <OptionsSummary products={draft.products} />
      <ul className="grid gap-2">
        {draft.products.map((entry) => {
          const product = products.get(entry.productId);
          return product === undefined ? null : (
            <GroupProductRow
              key={entry.productId}
              id={`${id}-${entry.productId}`}
              product={product}
              entry={entry}
              showSize={sizesOpen}
              problems={problems.byProduct[entry.productId] ?? []}
              onChange={(change) => changeProduct(entry.productId, change)}
            />
          );
        })}
      </ul>
      {sizesOpen ? null : <OpenSizesButton onOpen={() => setSizesOpen(true)} />}
      <ProblemList id={`${id}-problems`} problems={problems.general} />
    </>
  );
}

function GroupCard({
  draft,
  products,
  onChange,
}: {
  draft: GroupDraft;
  products: ReadonlyMap<string, SellableCatalogProduct>;
  onChange: (next: GroupDraft) => void;
}) {
  const id = `listing-group-${draft.key}`;
  return (
    <section aria-labelledby={`${id}-joined`} className="space-y-3 rounded-3xl border p-4">
      <div className="flex min-h-11 items-center gap-3">
        <Checkbox
          id={`${id}-joined`}
          checked={draft.joined}
          onCheckedChange={(next) => onChange({ ...draft, joined: next === true })}
        />
        <Label htmlFor={`${id}-joined`} className="font-semibold">
          Juntar num anúncio só
        </Label>
      </div>
      {draft.joined ? (
        <JoinedGroupBody id={id} draft={draft} products={products} onChange={onChange} />
      ) : (
        <p className="text-sm text-muted-foreground">
          Vão sair {pluralize(draft.products.length, "anúncio separado", "anúncios separados")}, um
          para cada produto.
        </p>
      )}
    </section>
  );
}

function hasProblems(
  drafts: readonly GroupDraft[],
  products: ReadonlyMap<string, SellableCatalogProduct>,
): boolean {
  return drafts.some((draft) => {
    const problems = groupDraftProblems(draft, products);
    return (
      problems.general.length > 0 ||
      Object.values(problems.byProduct).some((messages) => messages.length > 0)
    );
  });
}

function StepIntro() {
  return (
    <div className="space-y-1">
      <p className="text-footnote font-medium text-muted-foreground">Etapa 1 de 2</p>
      <h3 className="text-lg font-semibold tracking-tight">Anúncios que vão ser criados</h3>
      <p className="text-sm text-muted-foreground">
        Juntamos as cores e os tamanhos do mesmo produto num anúncio só. Confira o nome, a cor e o
        tamanho de cada um.
      </p>
    </div>
  );
}

/** The products that match no other: they go out as before, named so none looks lost. */
function AloneNote({ products }: { products: readonly SellableCatalogProduct[] }) {
  if (products.length === 0) {
    return null;
  }
  return (
    <p className="text-sm text-muted-foreground">
      {pluralize(products.length, "produto sai", "produtos saem")} num anúncio próprio, como hoje:{" "}
      {products.map((product) => product.title).join(", ")}.
    </p>
  );
}

function MercadoLivreNote() {
  return (
    <Alert>
      <AlertDescription>
        No Mercado Livre, as cores e tamanhos aparecem numa página só quando a conta já usa o modelo
        novo de anúncios. Na conta do modelo antigo, cada produto sai num anúncio próprio.
      </AlertDescription>
    </Alert>
  );
}

function ContinueButton({ blocked, onContinue }: { blocked: boolean; onContinue: () => void }) {
  return (
    <div className="space-y-2">
      <Button type="button" className="w-full" disabled={blocked} onClick={onContinue}>
        Continuar
      </Button>
      {blocked ? (
        <p className="text-center text-xs text-muted-foreground">
          Corrija o que está em vermelho para continuar.
        </p>
      ) : null}
    </div>
  );
}

/**
 * Step 1 of a bulk publication whose selection has sizes and colours of the same product: the
 * reseller confirms each suggested listing (name, colour and size of each product, which ones
 * join) before choosing stores and price.
 */
export function ListingGroupsStep({
  products,
  drafts,
  onChange,
  onContinue,
  sellsOnMercadoLivre,
}: {
  products: readonly SellableCatalogProduct[];
  drafts: readonly GroupDraft[];
  onChange: (drafts: GroupDraft[]) => void;
  onContinue: () => void;
  sellsOnMercadoLivre: boolean;
}) {
  const byId = new Map(products.map((product) => [product.id, product]));
  const grouped = new Set(
    drafts.flatMap((draft) => draft.products.map((entry) => entry.productId)),
  );
  return (
    <div className="space-y-5">
      <StepIntro />
      {drafts.map((draft) => (
        <GroupCard
          key={draft.key}
          draft={draft}
          products={byId}
          onChange={(next) =>
            onChange(drafts.map((entry) => (entry.key === next.key ? next : entry)))
          }
        />
      ))}
      <AloneNote products={products.filter((product) => !grouped.has(product.id))} />
      {sellsOnMercadoLivre ? <MercadoLivreNote /> : null}
      <ContinueButton blocked={hasProblems(drafts, byId)} onContinue={onContinue} />
    </div>
  );
}
