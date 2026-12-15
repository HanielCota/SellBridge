import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/server/environment", () => ({ environment: {} }));
// The static render makes no server calls; stand-ins keep server modules out.
vi.mock("@/features/fulfillment/listing-link.functions", () => ({
  linkOrderItemFn: vi.fn<() => void>(),
}));
vi.mock("@/features/manual-sales/manual-sale.functions", () => ({
  searchManualSaleProductsFn: vi.fn<() => void>(),
}));

const { PickerResults } = await import("./item-product-link");
type FoundProduct = import("./item-product-link").FoundProduct;

function product(index: number): FoundProduct {
  return {
    id: `p${index}`,
    sku: `KIT-${index}`,
    title: `Kit Camiseta ${index}`,
    supplierName: "Fornecedor",
    imageUrl: null,
    stock: 5,
    costCents: 3_000,
    suggestedPriceCents: 6_000,
  };
}

const SIX_PRODUCTS = [1, 2, 3, 4, 5, 6].map(product);

function render(left: number): string {
  return renderToStaticMarkup(
    <PickerResults
      products={SIX_PRODUCTS}
      loading={false}
      onChoose={() => undefined}
      more={{ left, loading: false, onLoad: () => undefined }}
    />,
  );
}

describe("PickerResults", () => {
  it("offers the rest of the catalog when more products match than the first page shows", () => {
    const html = render(158);

    expect(html).toContain("Ver mais produtos (faltam 158)");
  });

  it("hides the button once every matching product is on screen", () => {
    const html = render(0);

    expect(html).not.toContain("Ver mais produtos");
  });
});
