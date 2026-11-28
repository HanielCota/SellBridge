import { describe, expect, it } from "vitest";
import { parseProductCsv } from "./product-csv.ts";

const header = "sku;titulo;custo;estoque";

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
});
