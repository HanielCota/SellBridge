import { describe, expect, it } from "vitest";
import { parseProductCsv } from "./product-csv.ts";
import { normalizeImportFile } from "./supplier-panel-import.ts";
import { groupIssuesByRow } from "./supplier-panel-import-issues.ts";

const header = "sku;titulo;custo;estoque";

/** The messages the supplier panel shows for a file, by line of the file. */
function panelMessages(csv: string): [number, string[]][] {
  const normalized = normalizeImportFile(new TextEncoder().encode(csv));
  const errors = parseProductCsv(normalized.canonicalCsv).errors.map((error) => ({
    ...error,
    line: normalized.originalLines.get(error.line) ?? error.line,
  }));
  return groupIssuesByRow(errors, normalized.records, normalized).map((row) => [
    row.line,
    row.issues.map((issue) => issue.message),
  ]);
}

describe("spreadsheets with a client's mistakes", () => {
  it("drops invisible characters, so a code copied from a web page still counts as repeated", () => {
    const csv = `${header}\nA-1\u200B;Camiseta;12,90;1\nA-1;Camiseta;12,90;1\n`;

    const parsed = parseProductCsv(csv);

    expect(parsed.rows.map((row) => row.product.sku)).toEqual(["A-1"]);
    expect(parsed.errors).toEqual([{ line: 3, reason: "Código repetido no arquivo: A-1" }]);
  });

  it("reads NULL, undefined and N/A from another system as an empty cell", () => {
    const csv = `sku;titulo;descricao;custo;estoque;gtin
A-1;NULL;x;12,90;1;
A-2;Camiseta;undefined;12,90;1;N/A
`;

    const parsed = parseProductCsv(csv);

    expect(parsed.errors).toEqual([{ line: 2, reason: "Título: valor inválido" }]);
    expect(parsed.rows[0]?.product).toMatchObject({
      sku: "A-2",
      description: "",
      mercadoLivreAttributes: {},
    });
  });

  it("preserves meaningful joiners in product copy", () => {
    const title = "Kit de escritório";
    const description = "Escrito em فارسی: نیم\u200Cفاصله";
    const input = `${header};descricao\nA-1;${title};12,90;1;${description}\n`;

    expect(parseProductCsv(input).rows[0]?.product).toMatchObject({ title, description });
  });

  it("reads photos separated by a comma or a space as separate links", () => {
    const csv = [
      "sku;titulo;custo;estoque;imagens",
      "A-1;Camiseta;12,90;1;https://x.com/a.jpg, https://x.com/b.jpg",
      "A-2;Camiseta;12,90;1;https://x.com/a.jpg https://x.com/b.jpg",
      "A-3;Camiseta;12,90;1;https://x.com/w_300,h_200/foto da frente.jpg",
    ].join("\n");

    const parsed = parseProductCsv(csv);

    expect(parsed.rows.map((row) => row.product.imageUrls)).toEqual([
      ["https://x.com/a.jpg", "https://x.com/b.jpg"],
      ["https://x.com/a.jpg", "https://x.com/b.jpg"],
      ["https://x.com/w_300,h_200/foto%20da%20frente.jpg"],
    ]);
  });

  it("refuses a photo link that opens a page instead of the image", () => {
    const csv = [
      "sku;titulo;custo;estoque;imagens",
      "A-1;Camiseta;12,90;1;https://drive.google.com/file/d/abc/view?usp=sharing",
      "A-2;Camiseta;12,90;1;https://x.com/a.jpg|https://www.instagram.com/p/abc/",
      "A-3;Camiseta;12,90;1;https://www.dropbox.com/s/abc/a.jpg?dl=0",
      "A-4;Camiseta;12,90;1;https://drive.google.com/uc?export=view&id=abc|https://www.dropbox.com/s/abc/a.jpg?raw=1",
    ].join("\n");

    const parsed = parseProductCsv(csv);

    expect(parsed.rows.map((row) => row.product.sku)).toEqual(["A-4"]);
    expect(panelMessages(csv)[0]?.[1]).toEqual([
      'Link de uma página em vez do link da foto na coluna E, imagens (recebido: "https://drive.google.com/file/d/abc/view?usp=sharing"); esperado: abra a foto, clique nela com o botão direito, escolha Copiar endereço da imagem e cole esse link; links de página do Google Drive, Instagram ou Dropbox não servem.',
    ]);
  });

  it("refuses a package weight that looks like kilograms in the grams column", () => {
    const csv = [
      "sku;titulo;custo;estoque;peso_g",
      "A-1;Camiseta;12,90;1;0,5",
      "A-2;Camiseta;12,90;1;1,2",
      "A-3;Brinco;12,90;1;5",
      "A-4;Camiseta;12,90;1;350,5",
    ].join("\n");

    const parsed = parseProductCsv(csv);

    expect(parsed.rows.map((row) => row.product.sku)).toEqual(["A-3", "A-4"]);
    expect(panelMessages(csv)[0]?.[1]).toEqual([
      'O peso parece estar em quilos na coluna E, peso_g (recebido: "0,5"); esperado: escreva em gramas: 0,5 kg são 500 g.',
    ]);
  });

  it("refuses a code that Excel shortened to scientific notation", () => {
    const csv = `${header}\n7,89123E+12;Camiseta;12,90;1\n7.89123e+12;Bermuda;12,90;1\n`;

    const parsed = parseProductCsv(csv);

    expect(parsed.rows).toEqual([]);
    expect(panelMessages(csv)[0]).toEqual([
      2,
      [
        'O Excel trocou o código por um número abreviado na coluna A, sku (recebido: "7,89123E+12"); esperado: formate a coluna como Texto e digite o código completo de novo.',
      ],
    ]);
  });

  it("refuses shortened model codes instead of grouping unrelated variants", () => {
    const csv = [
      `${header};codigo_modelo;cor`,
      "A-1;Camiseta;12,90;1;7,89123E+12;Verde",
      "A-2;Bermuda;12,90;1;+7,89123E+12;Azul",
    ].join("\n");

    const parsed = parseProductCsv(csv, { gridColumns: true });

    expect(parsed.rows).toEqual([]);
    expect(parsed.errors).toEqual([
      { line: 2, reason: expect.stringMatching(/^Código do modelo: O Excel trocou/) },
      { line: 3, reason: expect.stringMatching(/^Código do modelo: O Excel trocou/) },
    ]);
  });

  it("refuses a cell where an Excel formula failed instead of importing it as text", () => {
    const csv = `${header}
#N/D;Camiseta;12,90;1
A-2;#REF!;12,90;1
`;

    const parsed = parseProductCsv(csv);

    expect(parsed.rows).toEqual([]);
    expect(parsed.errors.map((error) => error.line)).toEqual([2, 3]);
    expect(panelMessages(csv)).toEqual([
      [
        2,
        [
          'A fórmula desta célula deu erro no Excel na coluna A, sku (recebido: "#N/D"); esperado: corrija a fórmula ou digite o valor no lugar dela.',
        ],
      ],
      [
        3,
        [
          'A fórmula desta célula deu erro no Excel na coluna B, titulo (recebido: "#REF!"); esperado: corrija a fórmula ou digite o valor no lugar dela.',
        ],
      ],
    ]);
  });
});
