import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LabelPdfControl, type PdfState } from "./label-pdf-control";

function render(state: PdfState): string {
  return renderToStaticMarkup(
    <LabelPdfControl state={state} onSave={() => undefined} onRetry={() => undefined} />,
  );
}

describe("the label file's place in the batch result", () => {
  it("says the file is being built, with nothing to click yet", () => {
    const markup = render({ kind: "building" });

    expect(markup).toContain("Montando o arquivo das etiquetas…");
    expect(markup).toContain(' disabled=""');
  });

  it("offers to save the file again once it is ready", () => {
    const markup = render({ kind: "ready", url: "blob:labels" });

    expect(markup).toContain(">Baixar o arquivo de novo<");
  });

  it("keeps a failed file in view, saying so, with a way to build it again", () => {
    const markup = render({ kind: "failed" });

    expect(markup).toContain('role="alert"');
    expect(markup).toContain("Não foi possível montar o arquivo das etiquetas.");
    expect(markup).toContain(">Tentar montar de novo<");
  });
});
