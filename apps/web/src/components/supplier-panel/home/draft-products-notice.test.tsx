import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DraftProductsNotice, draftProductsTitle } from "./draft-products-notice";

const DRAFTS_HREF = "/fornecedor/painel/produtos?status=draft";

describe("DraftProductsNotice", () => {
  it("shows nothing when no product is in draft", () => {
    const html = renderToStaticMarkup(<DraftProductsNotice count={0} draftsHref={DRAFTS_HREF} />);

    expect(html).toBe("");
  });

  it("names the count, what is missing and opens the drafts tab", () => {
    const html = renderToStaticMarkup(<DraftProductsNotice count={3} draftsHref={DRAFTS_HREF} />);

    expect(html).toContain("Você tem 3 produtos em rascunho");
    expect(html).toContain("NCM, a origem, a unidade e o peso");
    expect(html).toContain(`href="${DRAFTS_HREF.replace("&", "&amp;")}"`);
    expect(html).toContain("Ver rascunhos");
  });

  it("uses the singular for one product", () => {
    expect(draftProductsTitle(1)).toBe("Você tem 1 produto em rascunho");
  });
});
