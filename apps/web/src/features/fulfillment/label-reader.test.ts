import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LABEL_READER_HEADER,
  fetchMarketplaceLabel,
  isLabelReaderRequest,
  labelReaderResponse,
  labelRequestInit,
} from "./label-reader";

const LABEL_URL = "/api/pedidos/0b9a1f7e-7c1d-4a8e-9f0e-2d3c4b5a6f70/etiqueta";

function answerWith(response: Response) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => response),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("labelRequestInit", () => {
  it("asks Shopee for the label with a POST the route accepts from the reseller", () => {
    const init = labelRequestInit("shopee");

    expect(init.method).toBe("POST");
    expect(init.body instanceof URLSearchParams ? init.body.toString() : null).toBe(
      "solicitar=revenda&tentativa=1",
    );
  });

  it("counts the check and asks Shopee for a new label only when the reseller asked", () => {
    const check = labelRequestInit("shopee", { attempt: 20, renew: false });
    const renew = labelRequestInit("shopee", { attempt: 1, renew: true });

    expect(check.body instanceof URLSearchParams ? check.body.toString() : null).toBe(
      "solicitar=revenda&tentativa=20",
    );
    expect(renew.body instanceof URLSearchParams ? renew.body.toString() : null).toBe(
      "solicitar=revenda&tentativa=1&pedir_de_novo=1",
    );
  });

  it("reads Mercado Livre and TikTok labels with a GET", () => {
    expect(labelRequestInit("mercado_livre").method).toBe("GET");
    expect(labelRequestInit("tiktok_shop").method).toBe("GET");
  });
});

describe("fetchMarketplaceLabel", () => {
  it("hands back the PDF as a file the label reader takes", async () => {
    answerWith(new Response("%PDF-1.7", { headers: { "content-type": "application/pdf" } }));

    const label = await fetchMarketplaceLabel(LABEL_URL, "mercado_livre");

    expect(label.kind).toBe("file");
    expect(label.kind === "file" ? label.file.type : null).toBe("application/pdf");
  });

  it("passes on Shopee's pickup confirmation instead of failing", async () => {
    answerWith(labelReaderResponse({ kind: "pickup", message: "Confirme a coleta" }, 409));

    const label = await fetchMarketplaceLabel(LABEL_URL, "shopee");

    expect(label).toEqual({ kind: "pickup", message: "Confirme a coleta" });
  });

  it("reports a label the marketplace is still preparing instead of failing", async () => {
    answerWith(labelReaderResponse({ kind: "waiting" }, 202));

    const label = await fetchMarketplaceLabel(LABEL_URL, "shopee");

    expect(label).toEqual({ kind: "waiting" });
  });

  it("throws the marketplace's reason when the label is refused", async () => {
    answerWith(
      labelReaderResponse({ kind: "refused", message: "A Shopee só libera a etiqueta..." }, 400),
    );

    await expect(fetchMarketplaceLabel(LABEL_URL, "shopee")).rejects.toThrow(
      "A Shopee só libera a etiqueta...",
    );
  });

  it("explains in Portuguese when the answer is neither a label nor a reason", async () => {
    answerWith(new Response("<html></html>", { headers: { "content-type": "text/html" } }));

    await expect(fetchMarketplaceLabel(LABEL_URL, "tiktok_shop")).rejects.toThrow(
      "Não conseguimos buscar a etiqueta agora",
    );
  });
});

describe("isLabelReaderRequest", () => {
  it("tells the window's request apart from a tab opening the label", () => {
    const fromWindow = new Request(`http://localhost${LABEL_URL}`, {
      headers: { [LABEL_READER_HEADER]: "1" },
    });

    expect(isLabelReaderRequest(fromWindow)).toBe(true);
    expect(isLabelReaderRequest(new Request(`http://localhost${LABEL_URL}`))).toBe(false);
  });
});
