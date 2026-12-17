import { describe, expect, it } from "vitest";
import { type PageText, type PageTextItem, shopeeSheets } from "./shopee-label-layout";

const A4 = { width: 595, height: 842 };

function text(value: string, left: number, bottom: number, width = 80): PageTextItem {
  return { text: value, left, bottom, width, height: 9 };
}

/** One Shopee label as its text lays out: the bar on top, the DACE summary at the bottom. */
function label(top: number, daceNumber: string): PageTextItem[] {
  return [
    text("DESTINATÁRIO", 30, top - 10, 60),
    text("Shopee", 250, top - 12, 40),
    text("Jefferson Luiz", 30, top - 25),
    text("REMETENTE", 30, top - 200, 50),
    text("N.º", 60, top - 300, 10),
    text(daceNumber, 75, top - 300, 40),
    text("Chave de Acesso DC-e", 60, top - 340, 230),
  ];
}

function declarationPage(daceNumber: string): PageText {
  return {
    ...A4,
    items: [
      text("DECLARAÇÃO AUXILIAR DE CONTEÚDO ELETRÔNICA", 40, 780, 200),
      text(`N.º ${daceNumber}`, 40, 700),
      text("IDENTIFICAÇÃO DO DESTINATÁRIO", 200, 500, 200),
    ],
  };
}

const twoLabels: PageText = {
  ...A4,
  items: [...label(820, "90475909"), ...label(410, "96367985")],
};

describe("shopeeSheets", () => {
  it("cuts each label out of its sheet and follows it with its declaration", () => {
    const sheets = shopeeSheets([
      twoLabels,
      declarationPage("96367985"),
      declarationPage("90475909"),
    ]);

    expect(sheets?.map((sheet) => [sheet.kind, sheet.pageIndex])).toEqual([
      ["label", 0],
      ["page", 2],
      ["label", 0],
      ["page", 1],
    ]);
  });

  it("keeps the first label above the second, apart from it", () => {
    const sheets = shopeeSheets([twoLabels]) ?? [];

    const [first, second] = sheets.flatMap((sheet) => (sheet.kind === "label" ? [sheet.box] : []));

    expect(first?.bottom).toBeGreaterThanOrEqual(second?.top ?? Number.POSITIVE_INFINITY);
    expect(first?.top).toBeLessThanOrEqual(A4.height);
    expect(second?.bottom).toBeGreaterThanOrEqual(0);
  });

  it("leaves room around the text for the QR codes and the barcode", () => {
    const [sheet] = shopeeSheets([{ ...A4, items: label(820, "90475909") }]) ?? [];

    expect(sheet?.kind === "label" ? sheet.box : null).toMatchObject({
      left: expect.closeTo(30 - 11.34, 1),
      right: expect.closeTo(290 + 11.34, 1),
    });
  });

  it("puts a page that matches no label at the end, never dropping it", () => {
    const stray = declarationPage("11111111");

    const sheets = shopeeSheets([{ ...A4, items: label(820, "90475909") }, stray]);

    expect(sheets?.at(-1)).toEqual({ kind: "page", pageIndex: 1 });
  });

  it("gives up on a file without any label, so it prints as it came", () => {
    expect(shopeeSheets([declarationPage("90475909")])).toBeNull();
  });

  it("gives up on a sheet with more labels than Shopee puts on one", () => {
    const crowded = {
      ...A4,
      items: [...label(820, "1111111"), ...label(560, "2222222"), ...label(300, "3333333")],
    };

    expect(shopeeSheets([crowded])).toBeNull();
  });

  it("gives up when a label carries no declaration number", () => {
    const withoutNumber = label(820, "x").filter((item) => item.text !== "x");

    expect(shopeeSheets([{ ...A4, items: withoutNumber }])).toBeNull();
  });
});

describe("shopeeSheets on a label page of its own", () => {
  it("keeps the whole page, so nothing near its edges is cut", () => {
    const labelPage = { width: 297.12, height: 419.04, items: label(410, "98437092") };

    const sheets = shopeeSheets([labelPage, declarationPage("98437092")]);

    expect(sheets).toEqual([
      { kind: "label", pageIndex: 0, box: { left: 0, bottom: 0, right: 297.12, top: 419.04 } },
      { kind: "page", pageIndex: 1 },
    ]);
  });
});
