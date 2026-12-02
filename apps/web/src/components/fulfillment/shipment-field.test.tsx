import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Field } from "./shipment-field";

function lineCount(markup: string): number {
  return markup.match(/<span/g)?.length ?? 0;
}

describe("Field", () => {
  it("keeps the message line taken before a message shows up, so nothing below moves", () => {
    const empty = renderToStaticMarkup(
      <Field label="Código" value="" onChange={() => undefined} reserveNote />,
    );
    const withError = renderToStaticMarkup(
      <Field
        label="Código"
        value=""
        onChange={() => undefined}
        reserveNote
        error="Digite o código"
      />,
    );

    expect(lineCount(empty)).toBe(1);
    expect(lineCount(withError)).toBe(1);
    expect(withError).toContain("Digite o código");
  });

  it("keeps the message line by default for a field that can show an error", () => {
    const empty = renderToStaticMarkup(
      <Field label="Código" value="" onChange={() => undefined} error={null} />,
    );
    const plain = renderToStaticMarkup(
      <Field label="Código" value="" onChange={() => undefined} />,
    );

    expect(lineCount(empty)).toBe(1);
    expect(lineCount(plain)).toBe(0);
  });
});
