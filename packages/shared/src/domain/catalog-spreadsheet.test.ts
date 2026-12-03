import { describe, expect, it } from "vitest";
import { MAX_PRODUCT_CSV_ROWS } from "../schemas/admin-suppliers.ts";
import {
  buildCatalogImport,
  detectSpreadsheet,
  findSourceLine,
  type DetectedSpreadsheet,
} from "./catalog-spreadsheet.ts";
import { parseProductCsv } from "./product-csv.ts";

const supplierHeader = [
  "SKU",
  "Nome produto",
  "Descrição",
  "Preço de custo",
  "Preço de venda",
  "Estoque",
  "URL Imagem 2",
  "URL Imagem 1",
  "Cor",
  "Tamanho",
  "Categoria Pai",
  "Categoria Filho",
];
const shopeeHeader = [
  "ID do Produto",
  "Nome do Produto",
  "SKU de referência",
  "Nome da Variação",
  "SKU da Variação",
  "Preço",
  "Descrição do Produto [Básico]",
  "Imagem de capa [Mídia]",
  "Imagem do produto 1 [Mídia]",
];
const categories = [
  { slug: "calcados", name: "Calçados" },
  { slug: "acessorios", name: "Acessórios" },
];

function supplierSheet(rows: string[][]): DetectedSpreadsheet {
  const detected = detectSpreadsheet(
    { name: "Sheet1", rows: [supplierHeader, ...rows] },
    "fornecedor.xlsx",
  );
  if (detected == null) {
    throw new Error("supplier sheet not detected");
  }
  return detected;
}

function shopeeSheet(rows: string[][]): DetectedSpreadsheet {
  const detected = detectSpreadsheet(
    { name: "Unificada", rows: [[], ["Exportado em 16/10"], shopeeHeader, ...rows] },
    "shopee.xlsx",
  );
  if (detected == null) {
    throw new Error("shopee sheet not detected");
  }
  return detected;
}

const bag = [
  "BOL-BEG",
  "BOLSA BAGUETE",
  "Bolsa compacta",
  "0.0",
  "27.859999999999999",
  "98.0",
  "https://cdn.example/2.jpg",
  "https://cdn.example/1.jpg",
  "BEGE",
  "UNICO",
  "Acessórios",
  "",
];
const sandal = [
  "SAN-TR-1718",
  "SANDALIA BABY",
  "Descrição do fornecedor",
  "",
  "14.7",
  "50",
  "",
  "https://cdn.example/s.jpg",
  "TRANSPARENTE",
  "17/18",
  "",
  "Calçados",
];

const envioVeloxHeader = [
  "SKU",
  "GTIN/EAN",
  "Nome produto",
  "Descrição",
  "NCM",
  "Origem",
  "Preço de custo",
  "Preço de venda",
  "Estoque",
  "Fornecedor",
  "Peso (Kg)",
  "URL Imagem 1",
  "Marca",
  "Cor",
  "Tamanho",
  "Categoria Pai",
  "Categoria Filho",
];
const envioVeloxRow = (sku: string, weight: string, parent: string, child: string) => [
  sku,
  "3700000000017",
  "SANDALIA BABY",
  "Sandália leve",
  "64021900",
  "0",
  "0",
  "14.7",
  "50",
  "StockShopp",
  weight,
  "https://cdn.example/s.jpg",
  "Passo Leve",
  "",
  "",
  parent,
  child,
];
describe("detectSpreadsheet", () => {
  it("deve reconhecer o catálogo do fornecedor e numerar as linhas como na planilha", () => {
    const sheet = supplierSheet([bag, ["", "", ""], sandal]);

    expect(sheet.kind).toBe("supplier-catalog");
    expect(sheet.source).toBe("fornecedor.xlsx › Sheet1");
    expect(sheet.rows.map((row) => row.rowNumber)).toEqual([2, 4]);
  });

  it("deve encontrar o cabeçalho da Shopee abaixo de linhas de título", () => {
    const sheet = shopeeSheet([["1", "Sandália", "", "Rosa,17/18", "SAN-RO-1718", "29.9"]]);

    expect(sheet.kind).toBe("shopee-listings");
    expect(sheet.rows[0]?.rowNumber).toBe(4);
  });

  it("deve retornar null quando nenhuma linha tem um cabeçalho conhecido", () => {
    const detected = detectSpreadsheet(
      {
        name: "Plan1",
        rows: [
          ["a", "b"],
          ["1", "2"],
        ],
      },
      "x.xlsx",
    );

    expect(detected).toBeNull();
  });
});

describe("buildCatalogImport", () => {
  it("deve converter o catálogo do fornecedor no CSV de importação", () => {
    const result = buildCatalogImport({ sheets: [supplierSheet([bag])], categories });

    const parsed = parseProductCsv(result.csv);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows[0]?.product).toMatchObject({
      sku: "BOL-BEG",
      title: "BOLSA BAGUETE - BEGE",
      description: "Bolsa compacta",
      costCents: 2786,
      stock: 98,
      categorySlug: "acessorios",
      imageUrls: ["https://cdn.example/1.jpg", "https://cdn.example/2.jpg"],
    });
    expect(result).toMatchObject({ productCount: 1, enrichedCount: 0, unmatchedListingSkus: [] });
  });

  it("fills NCM, origin, weight in grams, brand and category from an EnvioVelox sheet", () => {
    const sheet = detectSpreadsheet(
      {
        name: "Sheet1",
        rows: [
          envioVeloxHeader,
          envioVeloxRow("ENV-1", "0.25", "Calçados", "Calçados femininos"),
          envioVeloxRow("ENV-2", "0,7", "Brinquedos", ""),
        ],
      },
      "enviovelox.xlsx",
    );
    if (sheet === null) {
      throw new Error("EnvioVelox sheet not detected");
    }

    const parsed = parseProductCsv(buildCatalogImport({ sheets: [sheet], categories }).csv);

    expect(parsed.errors).toEqual([]);
    expect(parsed.rows[0]?.product).toMatchObject({
      sku: "ENV-1",
      categorySlug: "calcados",
      fiscal: { ncm: "64021900", origin: 0 },
      mercadoLivreAttributes: { BRAND: "Passo Leve", SELLER_PACKAGE_WEIGHT: "250 g" },
    });
    // An unknown category reaches the import as typed, so it can say why the product has none.
    expect(parsed.rows[1]?.product).toMatchObject({
      sku: "ENV-2",
      categorySlug: "Brinquedos",
      mercadoLivreAttributes: { BRAND: "Passo Leve", SELLER_PACKAGE_WEIGHT: "700 g" },
    });
  });

  it("reads an NCM that lost its leading zero and leaves an all-zero NCM blank", () => {
    const sheet = detectSpreadsheet(
      {
        name: "Sheet1",
        rows: [
          envioVeloxHeader,
          envioVeloxRow("ENV-3", "0.25", "Calçados", "").with(4, "4090000"),
          envioVeloxRow("ENV-4", "0.25", "Calçados", "").with(4, "00000000"),
        ],
      },
      "enviovelox.xlsx",
    );
    if (sheet === null) {
      throw new Error("EnvioVelox sheet not detected");
    }

    const parsed = parseProductCsv(buildCatalogImport({ sheets: [sheet], categories }).csv);

    expect(parsed.errors).toEqual([]);
    expect(parsed.rows[0]?.product.fiscal).toMatchObject({ ncm: "04090000" });
    expect(parsed.rows[1]?.product.fiscal?.ncm).toBeUndefined();
  });

  it("rounds a light EnvioVelox weight to whole grams instead of blocking the sheet", () => {
    const sheet = detectSpreadsheet(
      {
        name: "Sheet1",
        rows: [
          envioVeloxHeader,
          envioVeloxRow("ENV-5", "0.0055", "Calçados", ""),
          envioVeloxRow("ENV-6", "0,0004", "Calçados", ""),
        ],
      },
      "enviovelox.xlsx",
    );
    if (sheet === null) {
      throw new Error("EnvioVelox sheet not detected");
    }

    const parsed = parseProductCsv(buildCatalogImport({ sheets: [sheet], categories }).csv);

    expect(parsed.errors).toEqual([]);
    expect(parsed.rows[0]?.product.mercadoLivreAttributes).toMatchObject({
      SELLER_PACKAGE_WEIGHT: "6 g",
    });
    expect(parsed.rows[1]?.product.mercadoLivreAttributes).toMatchObject({
      SELLER_PACKAGE_WEIGHT: "1 g",
    });
  });

  it("deve preferir o preço de custo quando ele for maior que zero", () => {
    const withCost = bag.with(3, "20,5");

    const result = buildCatalogImport({ sheets: [supplierSheet([withCost])], categories });

    expect(parseProductCsv(result.csv).rows[0]?.product.costCents).toBe(2050);
  });

  it("deve ler ponto de milhar escrito como texto no custo e no estoque", () => {
    const typed = bag.with(3, "1.299").with(5, "1.000");

    const result = buildCatalogImport({ sheets: [supplierSheet([typed])], categories });

    expect(parseProductCsv(result.csv).rows[0]?.product).toMatchObject({
      costCents: 129_900,
      stock: 1000,
    });
  });

  it("deve ler o custo de uma célula de número com três casas como decimal, não como milhar", () => {
    // A formula such as 7,50 × 1,25 stores the number 9.375; only typed text carries a thousands dot.
    const formulaCost = bag.with(3, "9.375").with(5, "1.000");
    const sheet = detectSpreadsheet(
      { name: "Sheet1", rows: [supplierHeader, formulaCost], numberColumns: [[], [3]] },
      "fornecedor.xlsx",
    );
    if (sheet == null) {
      throw new Error("supplier sheet not detected");
    }

    const result = buildCatalogImport({ sheets: [sheet], categories });

    expect(parseProductCsv(result.csv).rows[0]?.product).toMatchObject({
      costCents: 938,
      stock: 1000,
    });
  });

  it("deve ler custo com milhar e centavos escrito como texto", () => {
    const typed = bag.with(3, "R$ 1.299,90");

    const result = buildCatalogImport({ sheets: [supplierSheet([typed])], categories });

    expect(parseProductCsv(result.csv).rows[0]?.product.costCents).toBe(129_990);
  });

  it("deve completar com preço, título, descrição e imagens da Shopee pelo SKU", () => {
    const listing = [
      "58270000437",
      "Sandália Baby Mel",
      "",
      "Transparente,17/18",
      "SAN-TR-1718",
      "29.899999999999999",
      'Descrição "Shopee"\r\ncom quebra',
      "https://cf.shopee/capa",
      "https://cdn.example/s.jpg",
    ];
    const orphan = ["1", "Outro", "", "", "SEM-FORNECEDOR", "10"];
    const sheets = [shopeeSheet([listing, orphan]), supplierSheet([bag, sandal])];

    const result = buildCatalogImport({ sheets, categories });

    const parsed = parseProductCsv(result.csv);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows[1]?.product).toMatchObject({
      sku: "SAN-TR-1718",
      title: "Sandália Baby Mel - Transparente 17/18",
      description: 'Descrição "Shopee"\ncom quebra',
      costCents: 1470,
      stock: 50,
      categorySlug: "calcados",
      imageUrls: ["https://cdn.example/s.jpg", "https://cf.shopee/capa"],
      suggestedPriceCents: 2990,
    });
    expect(result).toMatchObject({ enrichedCount: 1, unmatchedListingSkus: ["SEM-FORNECEDOR"] });
  });

  it("deve manter valores inválidos para a validação apontar a linha certa", () => {
    const invalid = bag.with(4, "abc").with(5, "2.5");
    const sheets = [supplierSheet([sandal, invalid])];

    const result = buildCatalogImport({ sheets, categories });

    const [error] = parseProductCsv(result.csv).errors;
    expect(error?.reason).toContain("Custo");
    expect(error?.reason).toContain("Estoque");
    expect(findSourceLine(result.lines, error?.line ?? 0)).toMatchObject({
      rowNumber: 3,
      sku: "BOL-BEG",
    });
  });

  it("deve mapear linhas do CSV de volta mesmo com descrições de várias linhas", () => {
    const multiline = bag.with(2, "a\nb\nc");
    const result = buildCatalogImport({ sheets: [supplierSheet([multiline, sandal])], categories });

    const sandalLine = parseProductCsv(result.csv).rows[1]?.line ?? 0;

    expect(sandalLine).toBe(5);
    expect(findSourceLine(result.lines, sandalLine)?.sku).toBe("SAN-TR-1718");
    expect(findSourceLine(result.lines, 1)).toBeNull();
  });

  it("deve exigir a planilha do fornecedor", () => {
    const sheets = [shopeeSheet([["1", "Sandália", "", "", "SKU", "10"]])];

    expect(() => buildCatalogImport({ sheets, categories })).toThrow(/planilha de produtos/);
  });

  it("deve recusar planilha do fornecedor sem produtos", () => {
    expect(() => buildCatalogImport({ sheets: [supplierSheet([])], categories })).toThrow(
      /não contém produtos/,
    );
  });

  it("deve recusar mais produtos do que a importação aceita", () => {
    const rows = Array.from({ length: MAX_PRODUCT_CSV_ROWS + 1 }, (_, index) =>
      bag.with(0, `SKU-${index}`),
    );

    expect(() => buildCatalogImport({ sheets: [supplierSheet(rows)], categories })).toThrow(
      /no máximo/,
    );
  });
});

/** The CSV problems of one bag row, located back on the spreadsheet row they came from. */
function rowProblems(row: string[]) {
  const result = buildCatalogImport({ sheets: [supplierSheet([row])], categories });
  return parseProductCsv(result.csv).errors.map((error) => ({
    row: findSourceLine(result.lines, error.line)?.rowNumber,
    reason: error.reason,
  }));
}

describe("números em formato brasileiro na planilha do fornecedor", () => {
  it.each(["1e3", "0x10", "Infinity"])(
    "não deve adivinhar o custo %j escrito como texto",
    (typed) => {
      expect(rowProblems(bag.with(4, typed))).toEqual([
        {
          row: 2,
          reason: `Custo: Não é um número (recebido: "${typed}"). Escreva o valor em reais, como 12,90`,
        },
      ]);
    },
  );

  it("deve recusar custo negativo dizendo a linha e o valor", () => {
    expect(rowProblems(bag.with(4, "-10,00"))).toEqual([
      {
        row: 2,
        reason: 'Custo: Número negativo (recebido: "-10,00"). Tire o sinal de menos',
      },
    ]);
  });

  it("deve recusar custo vazio dizendo a linha", () => {
    expect(rowProblems(bag.with(4, ""))).toEqual([
      { row: 2, reason: 'Custo: Célula vazia (recebido: ""). Preencha o valor, como 12,90' },
    ]);
  });

  it("deve recusar estoque com fração em vez de arredondar", () => {
    expect(rowProblems(bag.with(5, "1.000,5"))).toEqual([
      {
        row: 2,
        reason:
          'Estoque: Estoque com casas decimais (recebido: "1.000,5"). Use um número inteiro de unidades, como 25',
      },
    ]);
  });

  it("deve ler R$ com milhar e centavos no preço de venda", () => {
    const result = buildCatalogImport({
      sheets: [supplierSheet([bag.with(4, "R$ 1.234,56").with(5, "1.000")])],
      categories,
    });

    expect(parseProductCsv(result.csv).rows[0]?.product).toMatchObject({
      costCents: 123_456,
      stock: 1000,
    });
  });
});
