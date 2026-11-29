import type { ProductAwaitingReview } from "@sellbridge/database/repositories";
import { formatCents } from "@sellbridge/shared/money";
import { REVIEW_KIND_LABELS } from "@sellbridge/shared/supplier-product-review";
import {
  attributeLabel,
  formatAttributeValue,
  PRODUCT_ATTRIBUTES,
} from "@sellbridge/shared/supplier-product-attributes";
import { AdminFacts, AdminPanel, AdminStatus, type AdminFact } from "@/components/admin-console";
import { ProductVisual } from "@/components/catalog/product-visual";
import { SmartDate } from "@/components/data/smart-date";
import { REVIEW_KIND_TONES } from "./review-tones";

function ImageStrip({ product }: { product: ProductAwaitingReview }) {
  if (product.imageUrls.length === 0) {
    return (
      <ProductVisual
        imageUrl={null}
        title={product.title}
        categoryName={product.categoryName}
        className="aspect-[4/3] w-full rounded-xl md:aspect-square"
      />
    );
  }
  return (
    <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4" aria-label="Imagens do produto">
      {product.imageUrls.map((url, index) => (
        <li key={url} className={index === 0 ? "col-span-3 sm:col-span-4" : undefined}>
          <a
            href={url}
            target="_blank"
            rel="noreferrer noopener"
            className="block [-webkit-touch-callout:none]"
          >
            <img
              src={url}
              alt={index === 0 ? `Imagem principal de ${product.title}` : `Imagem ${index + 1}`}
              loading="lazy"
              draggable={false}
              className="aspect-square w-full rounded-xl bg-muted object-contain outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
            />
          </a>
        </li>
      ))}
    </ul>
  );
}

function attributeOrder(id: string): number {
  const index = PRODUCT_ATTRIBUTES.findIndex((attribute) => attribute.id === id);
  return index === -1 ? PRODUCT_ATTRIBUTES.length : index;
}

/** Known attributes in the form's order, then any other the product carries. */
function orderedAttributes(attributes: Readonly<Record<string, string>>): [string, string][] {
  return Object.entries(attributes).toSorted(
    ([first], [second]) =>
      attributeOrder(first) - attributeOrder(second) || first.localeCompare(second),
  );
}

function summaryFacts(product: ProductAwaitingReview): AdminFact[] {
  return [
    {
      key: "supplier",
      label: "Fornecedor",
      value: `${product.supplierName} · ${product.supplierCity} - ${product.supplierState}`,
    },
    { key: "sku", label: "Código", value: product.sku },
    { key: "category", label: "Categoria", value: product.categoryName ?? "Sem categoria" },
    {
      key: "kind",
      label: "Tipo de envio",
      value: (
        <AdminStatus
          tone={REVIEW_KIND_TONES[product.kind]}
          label={REVIEW_KIND_LABELS[product.kind]}
        />
      ),
    },
    {
      key: "submitted",
      label: "Enviado",
      value: product.submittedAt === null ? "Sem data" : <SmartDate date={product.submittedAt} />,
    },
    {
      key: "cost",
      label: "Custo",
      value: <span className="tabular-nums">{formatCents(product.costCents)}</span>,
    },
    {
      key: "suggested",
      label: "Preço sugerido",
      value: <span className="tabular-nums">{formatCents(product.suggestedPriceCents)}</span>,
    },
    {
      key: "stock",
      label: "Estoque",
      value: <span className="tabular-nums">{product.stock} un.</span>,
    },
  ];
}

/** The facts rail of the product under review: who sent it, what it costs, how much there is. */
export function ReviewSummary({ product }: { product: ProductAwaitingReview }) {
  return (
    <AdminPanel title="Resumo">
      <AdminFacts facts={summaryFacts(product)} />
    </AdminPanel>
  );
}

/** The product as resellers would find it in the catalog: the images and the description. */
export function ReviewCatalogPreview({ product }: { product: ProductAwaitingReview }) {
  return (
    <AdminPanel title="Prévia no catálogo" description="Como os revendedores veem o produto.">
      <div className="grid gap-6 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <ImageStrip product={product} />
        <p className="min-w-0 text-sm whitespace-pre-line break-words text-muted-foreground">
          {product.description.length > 0 ? product.description : "Sem descrição."}
        </p>
      </div>
    </AdminPanel>
  );
}

/** The marketplace attributes, with names and units instead of the raw ids. */
export function ReviewDatasheet({ product }: { product: ProductAwaitingReview }) {
  const entries = orderedAttributes(product.mercadoLivreAttributes);
  return (
    <AdminPanel title="Ficha técnica" count={entries.length}>
      {entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhum atributo.</p>
      ) : (
        <AdminFacts
          columns={2}
          facts={entries.map(([key, value]) => ({
            key,
            label: attributeLabel(key),
            value: formatAttributeValue(key, value),
          }))}
        />
      )}
    </AdminPanel>
  );
}
