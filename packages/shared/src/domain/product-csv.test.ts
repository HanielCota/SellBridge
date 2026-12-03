import { describe, expect, it } from "vitest";
import { SUPPLIER_TEXT_CONTACT_REFUSED } from "../schemas/contact-guard.ts";
import {
  MAX_PRODUCT_CSV_BYTES,
  MAX_PRODUCT_CSV_ROWS,
  adminSupplierSearchSchema,
  adminSupplierValuesSchema,
} from "../schemas/admin-suppliers.ts";
import {
  parseCsvMoney,
  parseProductCsv,
  PRODUCT_CSV_TEMPLATE,
  stockCappedNotice,
  zerosRestoredNotice,
} from "./product-csv.ts";

const header = "sku;titulo;custo;estoque";

describe("product CSV", () => {
  it("parses both decimal separators exactly into integer cents", () => {
    expect(parseCsvMoney("12,90")).toBe(1290);
    expect(parseCsvMoney("12.90")).toBe(1290);
    expect(parseCsvMoney("12,9")).toBe(1290);
    expect(parseCsvMoney("12")).toBe(1200);
    expect(parseCsvMoney("0.29")).toBe(29);
    for (const invalid of ["1.234,56", "12.999", "-1", "NaN", "", "21474836.48"]) {
      expect(parseCsvMoney(invalid)).toBeNull();
    }
  });

  it("accepts the downloadable UTF-8 model and optional columns", () => {
    const parsed = parseProductCsv(PRODUCT_CSV_TEMPLATE);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows[0]?.product).toMatchObject({
      sku: "EXEMPLO-001",
      costCents: 1290,
      stock: 10,
      categorySlug: null,
      active: true,
      suggestedPriceCents: 1990,
    });
  });

  it("accepts comma-delimited files with quoted decimals, escaped quotes and multiline descriptions", () => {
    const parsed = parseProductCsv(
      'sku,titulo,custo,estoque,descricao\r\nA,"Produto, ""novo""","12,90",2,"Primeira\r\nsegunda"\r\nB,Outro,12.90,3,Fim',
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows[0]).toMatchObject({
      line: 2,
      product: { title: 'Produto, "novo"', description: "Primeira\nsegunda", costCents: 1290 },
    });
    expect(parsed.rows[1]?.line).toBe(4);
  });

  it("reports physical line numbers and invalid fields without discarding other rows", () => {
    const parsed = parseProductCsv(
      `${header}\n\nA;Bom;12,90;1\nB;Ruim;xyz;-1\nC;Colunas;1\nD;Bom;12.90;0`,
    );
    expect(parsed.rows.map((row) => row.line)).toEqual([3, 6]);
    expect(parsed.errors).toEqual([
      {
        line: 4,
        reason:
          'Custo: Não é um número (recebido: "xyz"). Escreva o valor em reais, como 12,90; ' +
          'Estoque: Número negativo (recebido: "-1"). Use 0 quando não houver unidades',
      },
      { line: 5, reason: "Quantidade de colunas diferente do cabeçalho" },
    ]);
  });

  it("reports every invalid field in a row", () => {
    const parsed = parseProductCsv(`${header};gtin;peso_g\nA;Produto;xyz;-1;123;0`);
    expect(parsed.errors).toHaveLength(1);
    const reasons = parsed.errors[0]?.reason.split("; ") ?? [];
    expect(reasons).toEqual([
      'Custo: Não é um número (recebido: "xyz"). Escreva o valor em reais, como 12,90',
      'Estoque: Número negativo (recebido: "-1"). Use 0 quando não houver unidades',
      expect.stringMatching(/^GTIN: "123" não é um código de barras válido/),
      expect.stringMatching(/^Peso: "0" deve ser um número em gramas/),
    ]);
  });

  it("reports a line with zero cost as invalid", () => {
    const parsed = parseProductCsv(`${header}\nA;Primeiro;0;1\nB;Segundo;0,01;1`);
    expect(parsed.errors).toHaveLength(1);
    expect(parsed.errors[0]?.line).toBe(2);
    expect(parsed.errors[0]?.reason).toBe(
      "Custo: Informe o custo do produto (recebido: R$ 0,00; esperado: acima de zero)",
    );
  });

  it("rejects duplicated trimmed SKUs in the file", () => {
    const parsed = parseProductCsv(`${header}\nA;Primeiro;1;1\n A ;Segundo;2;2`);
    expect(parsed.errors).toEqual([{ line: 3, reason: "Código repetido no arquivo: A" }]);
  });

  it("validates image URLs, active flags and optional suggested prices", () => {
    const parsed = parseProductCsv(
      `${header};imagens;ativo;preco_sugerido\nA;Bom;1;2;https://example.com/1|https://example.com/2;nao;2.50\nB;Ruim;1;2;javascript:alert(1);talvez;abc`,
    );
    expect(parsed.rows[0]?.product).toMatchObject({
      active: false,
      imageUrls: ["https://example.com/1", "https://example.com/2"],
      suggestedPriceCents: 250,
    });
    expect(parsed.errors[0]?.reason).toContain("Imagens: valor inválido");
    expect(parsed.errors[0]?.reason).toContain("Ativo: valor inválido");
  });

  it("rejects malformed quotes and headers", () => {
    expect(parseProductCsv(`${header}\nA;"Aberto;1;1`).errors[0]?.reason).toBe(
      "Campo com aspas não foi fechado",
    );
    expect(parseProductCsv(`${header}\nA;"Fechado"x;1;1`).errors[0]?.reason).toBe(
      "Aspas inválidas no CSV",
    );
    for (const invalid of [
      "",
      header,
      "sku;sku;titulo;custo;estoque\nA;A;T;1;1",
      "sku;nome;custo;estoque\nA;T;1;1",
    ]) {
      expect(() => parseProductCsv(invalid)).toThrow(/CSV|produtos|planilha/);
    }
  });

  it("enforces the product count, including invalid rows", () => {
    const rows = Array.from({ length: MAX_PRODUCT_CSV_ROWS }, (_, index) => `${index};Produto;1;1`);
    expect(parseProductCsv([header, ...rows].join("\n")).rows).toHaveLength(MAX_PRODUCT_CSV_ROWS);
    expect(() => parseProductCsv([header, ...rows, "Ruim"].join("\n"))).toThrow("no máximo 1000");
  });

  it("enforces bytes rather than character count for accented text", () => {
    expect(() => parseProductCsv("á".repeat(MAX_PRODUCT_CSV_BYTES / 2 + 1))).toThrow("2 MiB");
  });
});

describe("admin catalog schemas", () => {
  it("falls back for invalid search parameters", () => {
    expect(adminSupplierSearchSchema.parse({ query: 5, page: "abc", pageSize: 500 })).toEqual({
      query: undefined,
      page: 1,
      pageSize: 20,
    });
  });
  it("asks only where the supplier ships from, with no delivery area", () => {
    const values = {
      name: "Teste",
      niche: "Teste",
      description: "",
      state: "SP",
      city: "São Paulo",
      logoUrl: null,
      contactEmail: null,
      acceptWithinHours: 24,
      dispatchWithinHours: 48,
    };
    expect(adminSupplierValuesSchema.parse(values)).toEqual(values);
    expect(adminSupplierValuesSchema.safeParse({ ...values, city: " " }).success).toBe(false);
  });

  it("refuses a line with more columns than any import needs, before the import blocks", () => {
    const columns = "sku;titulo;custo;estoque";
    expect(() =>
      parseProductCsv(`${columns}
A;B;1;1${";".repeat(60)}`),
    ).toThrow("no máximo 50 colunas");
    expect(() =>
      parseProductCsv(`${columns}
${";".repeat(2_000_000)}`),
    ).toThrow("no máximo 50 colunas");
  });

  it("caps cost and suggested price at the listing ceiling", () => {
    expect(parseCsvMoney("1000000,00")).toBe(100_000_000);
    expect(parseCsvMoney("1000000,01")).toBeNull();
  });
});

describe("contact details in a spreadsheet row", () => {
  it("refuses only the row with a contact and says why, keeping the rest of the file", () => {
    const parsed = parseProductCsv(
      [
        "sku;titulo;descricao;custo;estoque",
        "OK-1;Vaso de cerâmica;Pintado à mão;20,00;5",
        "BAD-1;Vaso de barro;Chama no WhatsApp 11 98765-4321;20,00;5",
      ].join("\n"),
    );
    expect(parsed.rows.map((row) => row.product.sku)).toEqual(["OK-1"]);
    expect(parsed.errors).toEqual([
      { line: 3, reason: `Descrição: ${SUPPLIER_TEXT_CONTACT_REFUSED}` },
    ]);
  });
});

describe("product CSV descriptions with emojis", () => {
  it("imports the row with the description stored without emojis, and counts it", () => {
    const content = [
      "sku;titulo;descricao;custo;estoque",
      "EMO-1;Camiseta básica;🔥 Camiseta de algodão 🔥 #verão;12,90;5",
      "EMO-2;Camiseta lisa;Sem emoji, com acento: ótima;12,90;5",
    ].join("\n");

    const parsed = parseProductCsv(content);

    expect(parsed.errors).toEqual([]);
    expect(parsed.rows.map((row) => row.product.description)).toEqual([
      "Camiseta de algodão #verão",
      "Sem emoji, com acento: ótima",
    ]);
    expect(parsed.emojisRemoved).toBe(1);
  });
});

describe("grid columns in the product CSV", () => {
  const gridHeader = "sku;titulo;custo;estoque;codigo_modelo;cor;tamanho";

  it("reads the model code, colour and size of each row while grids are on", () => {
    const parsed = parseProductCsv(`${gridHeader}\nTEN-P-38;Tênis Casual;59,90;5;TEN;Preto;38`, {
      gridColumns: true,
    });

    expect(parsed.rows[0]?.product.grid).toEqual({ modelCode: "TEN", color: "Preto", size: "38" });
  });

  it("reads a model code typed in lowercase as the same code in capitals", () => {
    const parsed = parseProductCsv(
      `${gridHeader}
TEN-P-38;Tênis Casual;59,90;5; ten-casual ;Preto;38`,
      {
        gridColumns: true,
      },
    );

    expect(parsed.rows[0]?.product.grid?.modelCode).toBe("TEN-CASUAL");
  });

  it("refuses the grid columns while grids are off", () => {
    expect(() =>
      parseProductCsv(`${gridHeader}\nTEN-P-38;Tênis Casual;59,90;5;TEN;Preto;38`),
    ).toThrow("Cabeçalho inválido");
  });

  it("asks for the model code of a row that has a colour", () => {
    const parsed = parseProductCsv(`${gridHeader}\nTEN-P-38;Tênis Casual;59,90;5;;Preto;38`, {
      gridColumns: true,
    });

    expect(parsed.errors[0]?.reason).toContain("Código do modelo: informe o mesmo código");
  });

  it("asks for a colour or a size of a row that has a model code", () => {
    const parsed = parseProductCsv(`${gridHeader}\nTEN-P-38;Tênis Casual;59,90;5;TEN;;`, {
      gridColumns: true,
    });

    expect(parsed.errors[0]?.reason).toContain("Cor e tamanho: informe a cor, o tamanho");
  });

  it("leaves a row without grid cells as a product of its own", () => {
    const parsed = parseProductCsv(`${gridHeader}\nAVULSO;Caneca;19,90;5;;;`, {
      gridColumns: true,
    });

    expect(parsed.rows[0]?.product.grid).toBeUndefined();
  });
});

describe("stock above the limit in the team import", () => {
  it("lowers a stock above the limit to it instead of refusing the line", () => {
    const parsed = parseProductCsv(`${header}\nA;Primeiro;1;99999999\nB;Segundo;1;5`, {
      capStock: true,
    });

    expect(parsed.errors).toEqual([]);
    expect(parsed.rows.map((row) => row.product.stock)).toEqual([10_000_000, 5]);
    expect(parsed.stockCapped).toEqual(["A"]);
  });

  it("still refuses a stock above the limit where the cap is off", () => {
    const parsed = parseProductCsv(`${header}\nA;Primeiro;1;99999999`);

    expect(parsed.errors[0]?.reason).toBe(
      'Estoque: Acima do máximo aceito (recebido: "99999999"). Use no máximo 10000000',
    );
    expect(parsed.stockCapped).toEqual([]);
  });

  it("names the products whose stock was lowered", () => {
    expect(stockCappedNotice(["A"])).toBe(
      "O produto A tinha estoque acima de 10.000.000 e entra com 10.000.000, o máximo aceito.",
    );
    expect(stockCappedNotice(["A", "B", "C", "D", "E", "F", "G"])).toBe(
      "7 produtos tinham estoque acima de 10.000.000 (A, B, C, D, E e mais 2) e entram com 10.000.000, o máximo aceito.",
    );
    expect(stockCappedNotice([])).toBeNull();
  });
});

describe("leading zeros a spreadsheet dropped", () => {
  it("counts the codes that got their leading zeros back, by column", () => {
    const parsed = parseProductCsv(
      `${header};ncm;cest;gtin
A;Mel;1;5;4090000;100100;36000291452
B;Café;1;5;9012100;;
C;Outro;1;5;85176200;;`,
    );

    expect(parsed.errors).toEqual([]);
    expect(parsed.zerosRestored).toEqual({ ncm: 2, cest: 1, gtin: 1 });
  });

  it("groups the padded codes in one notice", () => {
    expect(zerosRestoredNotice({ ncm: 12, cest: 0, gtin: 1 })).toBe(
      "A planilha apagou o zero da frente de alguns códigos e nós completamos: NCM de 12 produtos e GTIN de 1 produto. Confira se estão certos antes de importar.",
    );
    expect(zerosRestoredNotice({ ncm: 0, cest: 0, gtin: 0 })).toBeNull();
  });
});

const costReason = (cost: string) =>
  parseProductCsv(`${header}\nA;Produto;${cost};1`).errors[0]?.reason;
const stockReason = (stock: string) =>
  parseProductCsv(`${header}\nA;Produto;10,00;${stock}`).errors[0]?.reason;

describe("Brazilian number formats in the product CSV", () => {
  it.each([
    [
      "R$ 10,90",
      'Custo: Tem R$ ou espaço junto do número (recebido: "R$ 10,90"). Deixe só o número, como 12,90',
    ],
    ["1.234,56", 'Custo: Tem ponto de milhar (recebido: "1.234,56"). Escreva sem o ponto: 1234,56'],
    ["1.000", 'Custo: Tem ponto de milhar (recebido: "1.000"). Escreva sem o ponto: 1000'],
    [
      "1,234",
      'Custo: Não dá para saber onde começam os centavos (recebido: "1,234"). Use a vírgula só antes dos centavos, com até 2 números depois dela, como 12,90',
    ],
    [
      "1.234.56",
      'Custo: Não dá para saber onde começam os centavos (recebido: "1.234.56"). Use a vírgula só antes dos centavos, com até 2 números depois dela, como 12,90',
    ],
    ["-5,00", 'Custo: Número negativo (recebido: "-5,00"). Tire o sinal de menos'],
    ["abc", 'Custo: Não é um número (recebido: "abc"). Escreva o valor em reais, como 12,90'],
    ["", 'Custo: Célula vazia (recebido: ""). Preencha o valor, como 12,90'],
    ["NaN", 'Custo: Célula vazia (recebido: ""). Preencha o valor, como 12,90'],
    [
      "1000000,01",
      'Custo: Acima do máximo aceito (recebido: "1000000,01"). Confira o valor; o máximo é 1000000,00',
    ],
  ])("refuses the cost %j with the value and how to write it", (cost, reason) => {
    expect(costReason(cost)).toBe(reason);
  });

  it.each([
    ["1.000", 'Estoque: Tem ponto de milhar (recebido: "1.000"). Escreva sem o ponto: 1000'],
    [
      "2,5",
      'Estoque: Estoque com casas decimais (recebido: "2,5"). Use um número inteiro de unidades, como 25',
    ],
    ["-3", 'Estoque: Número negativo (recebido: "-3"). Use 0 quando não houver unidades'],
    [
      "dez",
      'Estoque: Não é um número (recebido: "dez"). Escreva a quantidade só com números, como 25',
    ],
    [
      "",
      'Estoque: Célula vazia (recebido: ""). Preencha a quantidade; use 0 quando não houver unidades',
    ],
  ])("refuses the stock %j with the value and how to write it", (stock, reason) => {
    expect(stockReason(stock)).toBe(reason);
  });

  it("reads plain amounts with either decimal separator into integer cents", () => {
    const parsed = parseProductCsv(`${header}\nA;Um;12;0\nB;Dois;12,9;10000000\nC;Tres;12.90;7`);

    expect(parsed.errors).toEqual([]);
    expect(parsed.rows.map((row) => [row.product.costCents, row.product.stock])).toEqual([
      [1200, 0],
      [1290, 10_000_000],
      [1290, 7],
    ]);
  });

  it("names the suggested price and keeps an empty one optional", () => {
    const parsed = parseProductCsv(
      `${header};preco_sugerido\nA;Um;10,00;1;1.999,90\nB;Dois;10,00;1;`,
    );

    expect(parsed.errors).toEqual([
      {
        line: 2,
        reason:
          'Preço sugerido: Tem ponto de milhar (recebido: "1.999,90"). Escreva sem o ponto: 1999,90',
      },
    ]);
    expect(parsed.rows[0]?.product.suggestedPriceCents).toBeUndefined();
  });
});
