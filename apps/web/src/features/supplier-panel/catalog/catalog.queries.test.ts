import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { dropClosedProductForm, supplierPanelProductFormQueryOptions } from "./catalog.queries";

const server = vi.hoisted(() => ({ stock: 5 }));

vi.mock("./catalog.functions", () => ({
  supplierPanelListProducts: async () => ({ products: [] }),
  supplierPanelGetProductForm: async () => ({ product: { stock: server.stock } }),
}));

async function openForm(queryClient: QueryClient, productId?: string) {
  const observer = new QueryObserver(
    queryClient,
    supplierPanelProductFormQueryOptions("supplier-1", productId),
  );
  const unsubscribe = observer.subscribe(() => undefined);
  const openedWith = observer.getCurrentResult();
  await vi.waitFor(() => expect(observer.getCurrentResult().isFetching).toBe(false));
  const loaded = observer.getCurrentResult();
  return { openedWith, loaded, close: unsubscribe };
}

async function afterClose() {
  await new Promise((resolve) => setTimeout(resolve, 10));
}

describe("supplierPanelProductFormQueryOptions", () => {
  it("reopens a saved product with the stock changed while its form was closed", async () => {
    const queryClient = new QueryClient();
    server.stock = 5;
    const first = await openForm(queryClient, "product-1");
    first.close();
    await afterClose();
    server.stock = 3;

    const reopened = await openForm(queryClient, "product-1");

    expect(reopened.openedWith.isPending).toBe(true);
    expect(reopened.loaded.data?.product?.stock).toBe(3);
    reopened.close();
  });

  it("reopens a product created in this session with the stock changed after its form closed", async () => {
    const queryClient = new QueryClient();
    // The first autosave of a new product writes its copy before the form is keyed by its id.
    queryClient.setQueryData(["supplier-panel", "supplier-1", "catalog", "form", "product-2"], {
      product: { stock: 5 },
    });
    const first = await openForm(queryClient, "product-2");
    first.close();
    dropClosedProductForm(queryClient, "supplier-1", "product-2");
    await afterClose();
    server.stock = 2;

    const reopened = await openForm(queryClient, "product-2");

    expect(reopened.openedWith.isPending).toBe(true);
    expect(reopened.loaded.data?.product?.stock).toBe(2);
    reopened.close();
  });

  it("keeps a product's form copy while a form still shows it", async () => {
    const queryClient = new QueryClient();
    server.stock = 4;
    const open = await openForm(queryClient, "product-3");

    dropClosedProductForm(queryClient, "supplier-1", "product-3");

    const key = supplierPanelProductFormQueryOptions("supplier-1", "product-3").queryKey;
    expect(queryClient.getQueryData(key)).toEqual({ product: { stock: 4 } });
    open.close();
  });
});
