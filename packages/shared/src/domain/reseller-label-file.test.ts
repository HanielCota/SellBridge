import { describe, expect, it } from "vitest";
import {
  forwardNeedsResellerLabel,
  MAX_RESELLER_LABEL_BYTES,
  resellerLabelFormat,
} from "./reseller-label-file.ts";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("resellerLabelFormat", () => {
  it("reads a PDF from its content", () => {
    expect(resellerLabelFormat(bytes("%PDF-1.7\n..."))).toBe("pdf");
  });

  it("reads a thermal label, also when it stores and clears its own drawing", () => {
    const label =
      "~DGR:DEMO.GRF,00080,010,FFFF^XA^CI28^PW800^FO50,50^A0N,30,30^FH^FDRua S_C3_A3o Jo_C3_A3o^FS^BY3^BCN,100,Y,N,N^FDBR123^FS^XGR:DEMO.GRF,1,1^FS^PQ1^IDR:DEMO.GRF^FS^XZ\n";

    expect(resellerLabelFormat(bytes(label))).toBe("zpl");
  });

  it.each([
    ["changes the printer's saved settings", "^XA^FDx^FS^JUS^XZ"],
    ["changes the printer's network", "^XA^FDx^FS^NS1,10.0.0.1^XZ"],
    ["sets a password", "^XA^FDx^FS^KP1234^XZ"],
    ["restarts the printer", "~JR^XA^FDx^FS^XZ"],
    ["hides a command after a line break", "^XA^FDx^FS^\nJUS^XZ"],
    ["sends a printer setting before the label", '! U1 setvar "a.b" "c"\n^XA^FDx^FS^XZ'],
    ["sends a printer setting between labels", '^XA^FDx^FS^XZ{}{"a.b":"c"}^XA^FDy^FS^XZ'],
    [
      "sends a printer setting after a stored image",
      '~DGR:A.GRF,00001,001,FF\n! U1 setvar "a.b" "c"\n^XA^FDx^FS^XZ',
    ],
    ["asks for hundreds of copies", "^XA^FDx^FS^PQ500^XZ"],
  ])("refuses a thermal label that %s", (_case, label) => {
    expect(() => resellerLabelFormat(bytes(label))).toThrow("comandos que não aceitamos");
  });

  it.each([
    ["an empty file", ""],
    ["a text with only the address", "Rua das Flores, 10\nCEP 01001-000"],
    ["a page dressed as a label", "<html><script>alert(1)</script></html>"],
  ])("refuses %s", (_case, content) => {
    expect(() => resellerLabelFormat(bytes(content))).toThrow("não dá para imprimir");
  });

  it("refuses a file over the limit", () => {
    const file = new Uint8Array(MAX_RESELLER_LABEL_BYTES + 1);
    file.set(bytes("%PDF-"));

    expect(() => resellerLabelFormat(file)).toThrow("limite de 5 MB");
  });
});

describe("forwardNeedsResellerLabel", () => {
  const typed = {
    manualSale: true,
    marketplace: "shopee",
    catalogKinds: ["supplier"],
  } as const;

  it("asks for the label of a typed sale one supplier ships", () => {
    expect(forwardNeedsResellerLabel(typed)).toBe(true);
  });

  it.each([
    ["the sale came from a connected store", { ...typed, manualSale: false }],
    ["the reseller ships it", { ...typed, catalogKinds: ["seller"] as const }],
    ["two suppliers ship it", { ...typed, catalogKinds: ["supplier", "supplier"] as const }],
  ])("does not ask when %s", (_case, sale) => {
    expect(forwardNeedsResellerLabel(sale)).toBe(false);
  });
});
