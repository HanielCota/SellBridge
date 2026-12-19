import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ScanCheck } from "./scan-check";

vi.mock("@/features/supplier-panel/orders/orders.functions", () => ({
  scanSupplierShipmentFn: vi.fn<() => Promise<unknown>>(),
}));

function render(): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <ScanCheck supplierId="supplier-1" />
    </QueryClientProvider>,
  );
}

function modeButtons(markup: string): { label: string; pressed: boolean }[] {
  return [...markup.matchAll(/<button[^>]*aria-pressed="(true|false)"[^>]*>([^<]+)/g)].map(
    (match) => ({ pressed: match[1] === "true", label: match[2] ?? "" }),
  );
}

describe("the barcode reader", () => {
  it("opens on marking each read parcel as shipped", () => {
    const markup = render();

    expect(modeButtons(markup)).toEqual([
      { label: "Marcar como enviado", pressed: true },
      { label: "Marcar como pronto para envio", pressed: false },
    ]);
    expect(markup).toContain("Cada pacote lido fica &quot;Enviado&quot;");
  });
});
