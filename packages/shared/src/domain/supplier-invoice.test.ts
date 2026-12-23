import { describe, expect, it } from "vitest";
import { EMPTY_PRODUCT_FISCAL, type ProductFiscal } from "./product-fiscal.ts";
import { onBehalfCfopsSchema, suggestedTaxDefaults } from "./supplier-fiscal.ts";
import {
  blingInvoiceOutcome,
  formatAccessKey,
  invoiceFileName,
  invoiceCfopProblem,
  invoiceStopReason,
  invoiceValueProblem,
  MissingInvoiceDataError,
  nextInvoiceAttemptAt,
  onBehalfCfop,
  resellerInvoiceRecipient,
  parcelNoteKinds,
  resolveInvoiceItemTax,
} from "./supplier-invoice.ts";

const DEFAULTS = suggestedTaxDefaults("simples");
const PRODUCT: ProductFiscal = { ...EMPTY_PRODUCT_FISCAL, ncm: "64029990", origin: 0, unit: "PAR" };

describe("resolveInvoiceItemTax", () => {
  it("uses the in-state CFOP when the supplier and the recipient share the state", () => {
    const tax = resolveInvoiceItemTax({
      sku: "SB-1",
      product: PRODUCT,
      defaults: DEFAULTS,
      supplierState: "MG",
      recipientState: "mg",
      recipientPaysIcms: false,
    });

    expect(tax.cfop).toBe("5102");
  });

  it("uses the final-consumer CFOP for a person in another state", () => {
    const tax = resolveInvoiceItemTax({
      sku: "SB-1",
      product: PRODUCT,
      defaults: DEFAULTS,
      supplierState: "MG",
      recipientState: "SP",
      recipientPaysIcms: false,
    });

    expect(tax.cfop).toBe("6108");
  });

  it("uses the company CFOP for a buyer with a state registration in another state", () => {
    const tax = resolveInvoiceItemTax({
      sku: "SB-1",
      product: PRODUCT,
      defaults: DEFAULTS,
      supplierState: "MG",
      recipientState: "SP",
      recipientPaysIcms: true,
    });

    expect(tax.cfop).toBe("6102");
  });

  it("follows the supplier's own final-consumer CFOP", () => {
    const defaults = { ...DEFAULTS, cfopOutOfStateConsumer: "6107" };

    const tax = resolveInvoiceItemTax({
      sku: "SB-1",
      product: { ...PRODUCT, cfopOutOfState: "6108" },
      defaults,
      supplierState: "MG",
      recipientState: "SP",
      recipientPaysIcms: false,
    });

    expect(tax.cfop).toBe("6107");
  });

  it("lets the product's own codes beat the supplier's defaults", () => {
    const product = {
      ...PRODUCT,
      cfopOutOfState: "6108",
      icmsCode: "500",
      pisCofinsCst: "07",
    };

    const tax = resolveInvoiceItemTax({
      sku: "SB-1",
      product,
      defaults: DEFAULTS,
      supplierState: "MG",
      recipientState: "SP",
      recipientPaysIcms: true,
    });

    expect(tax).toMatchObject({ cfop: "6108", icmsCode: "500", pisCofinsCst: "07", unit: "PAR" });
  });

  it("falls back to the supplier's origin and unit when the product has none", () => {
    const product = { ...PRODUCT, origin: null, unit: null };

    const tax = resolveInvoiceItemTax({
      sku: "SB-1",
      product,
      defaults: DEFAULTS,
      supplierState: "MG",
      recipientState: "MG",
      recipientPaysIcms: false,
    });

    expect(tax).toMatchObject({ origin: 0, unit: "UN" });
  });

  it("throws MissingInvoiceDataError when the product has no NCM", () => {
    const product = { ...PRODUCT, ncm: null };

    const resolve = () =>
      resolveInvoiceItemTax({
        sku: "SB-9",
        product,
        defaults: DEFAULTS,
        supplierState: "MG",
        recipientState: "MG",
        recipientPaysIcms: false,
      });

    expect(resolve).toThrow(MissingInvoiceDataError);
  });
});

describe("blingInvoiceOutcome", () => {
  it.each([
    [5, "authorized"],
    [6, "authorized"],
    [2, "cancelled"],
    [1, "editable"],
    [4, "refused"],
    [9, "refused"],
    [11, "refused"],
    [3, "waiting"],
    [8, "waiting"],
    [10, "waiting"],
  ] as const)("reads situacao %i as %s", (situacao, outcome) => {
    expect(blingInvoiceOutcome(situacao)).toBe(outcome);
  });
});

describe("nextInvoiceAttemptAt", () => {
  const now = new Date("2026-11-10T12:00:00Z");

  it("waits 2 minutes after the first failure", () => {
    expect(nextInvoiceAttemptAt(1, now).toISOString()).toBe("2026-11-10T12:02:00.000Z");
  });

  it("doubles the wait after each failure", () => {
    expect(nextInvoiceAttemptAt(3, now).toISOString()).toBe("2026-11-10T12:08:00.000Z");
  });

  it("never waits more than an hour", () => {
    expect(nextInvoiceAttemptAt(20, now).toISOString()).toBe("2026-11-10T13:00:00.000Z");
  });

  it("throws RangeError when attempts is zero", () => {
    expect(() => nextInvoiceAttemptAt(0, now)).toThrow(RangeError);
  });
});

describe("invoiceCfopProblem", () => {
  it("returns null when every line carries the expected CFOP", () => {
    const problem = invoiceCfopProblem([{ sku: "SB-1", expectedCfop: "6102", actualCfop: "6102" }]);

    expect(problem).toBeNull();
  });

  it("names the product and both CFOPs when the ERP chose another one", () => {
    const problem = invoiceCfopProblem([
      { sku: "SB-1", expectedCfop: "6102", actualCfop: "6102" },
      { sku: "SB-2", expectedCfop: "6102", actualCfop: "6405" },
    ]);

    expect(problem).toContain("SB-2");
    expect(problem).toContain("6405");
    expect(problem).toContain("6102");
  });

  it("holds back a line the ERP left without a CFOP", () => {
    const problem = invoiceCfopProblem([{ sku: "SB-1", expectedCfop: "5102", actualCfop: null }]);

    expect(problem).toContain("sem CFOP");
  });
});

describe("invoiceValueProblem", () => {
  const EXPECTED = [{ sku: "SB-1", quantity: 2, unitPriceCents: 1790 }];

  it("returns null when each product adds up to the supplier's price", () => {
    const problem = invoiceValueProblem(EXPECTED, [
      { sku: "SB-1", quantity: 1, unitPriceCents: 1790 },
      { sku: "SB-1", quantity: 1, unitPriceCents: 1790 },
    ]);

    expect(problem).toBeNull();
  });

  it("names the product and both values when the draft has another price", () => {
    const problem = invoiceValueProblem(EXPECTED, [
      { sku: "SB-1", quantity: 2, unitPriceCents: 3990 },
    ]);

    expect(problem).toContain("SB-1");
    expect(problem).toContain("79,80");
    expect(problem).toContain("35,80");
  });

  it("holds the draft when two products swapped prices and the total stays the same", () => {
    const problem = invoiceValueProblem(
      [
        { sku: "SB-1", quantity: 1, unitPriceCents: 1000 },
        { sku: "SB-2", quantity: 1, unitPriceCents: 2000 },
      ],
      [
        { sku: "SB-1", quantity: 1, unitPriceCents: 2000 },
        { sku: "SB-2", quantity: 1, unitPriceCents: 1000 },
      ],
    );

    expect(problem).toContain("SB-1");
  });

  it.each([
    ["the ERP gave no price", [{ sku: "SB-1", quantity: 2, unitPriceCents: null }]],
    ["the ERP gave no quantity", [{ sku: "SB-1", quantity: null, unitPriceCents: 1790 }]],
    ["the product is not on the draft", []],
  ])("holds the draft when %s", (_case, actual) => {
    expect(invoiceValueProblem(EXPECTED, actual)).toContain("Não deu para conferir");
  });

  it("holds the draft when it carries a product of another parcel", () => {
    const problem = invoiceValueProblem(EXPECTED, [
      ...EXPECTED,
      { sku: "SB-9", quantity: 1, unitPriceCents: 500 },
    ]);

    expect(problem).toContain("SB-9");
  });
});

describe("formatAccessKey", () => {
  it("prints the 44 digits in groups of four", () => {
    const formatted = formatAccessKey("31261111222333000181550010000012341000012345");

    expect(formatted).toBe("3126 1111 2223 3300 0181 5500 1000 0012 3410 0001 2345");
  });
});

describe("invoiceStopReason", () => {
  const ready = {
    status: "queued",
    erpConnected: true,
    saleGoesAhead: true,
    emissionOn: true,
    missingLines: 0,
  } as const;

  it("lets a note for a sale that goes ahead go on", () => {
    expect(invoiceStopReason(ready)).toBeNull();
  });

  it("stops a note not sent yet when the order was cancelled", () => {
    expect(invoiceStopReason({ ...ready, saleGoesAhead: false })).toBe("sale_not_going_ahead");
  });

  it("stops a note not sent yet when the supplier turned emission off", () => {
    expect(invoiceStopReason({ ...ready, emissionOn: false })).toBe("emission_off");
  });

  it("stops a note that would leave an item out", () => {
    expect(invoiceStopReason({ ...ready, missingLines: 1 })).toBe("missing_lines");
  });

  it("stops any note when the ERP was disconnected", () => {
    expect(invoiceStopReason({ ...ready, status: "sent", erpConnected: false })).toBe(
      "erp_disconnected",
    );
  });

  it("keeps reading the answer of a note already sent to SEFAZ", () => {
    expect(invoiceStopReason({ ...ready, status: "sent", saleGoesAhead: false })).toBeNull();
  });
});

describe("invoiceFileName", () => {
  const accessKey = "31261111222333000181550010000012341000012345";

  it("names the files by the note's number", () => {
    expect(invoiceFileName({ number: "1234", accessKey }, "xml")).toBe("nfe-1234.xml");
    expect(invoiceFileName({ number: "1234", accessKey }, "danfe")).toBe("danfe-1234.pdf");
  });

  it("keeps quotes and slashes out of the name", () => {
    expect(invoiceFileName({ number: '12"/../34', accessKey }, "xml")).toBe("nfe-1234.xml");
  });

  it("falls back to the access key when the note has no number", () => {
    expect(invoiceFileName({ number: null, accessKey }, "danfe")).toBe(`danfe-${accessKey}.pdf`);
  });
});

describe("onBehalfCfop", () => {
  const cfops = onBehalfCfopsSchema.parse({});

  it("uses the in-state remessa CFOP when the buyer is in the supplier's state", () => {
    const cfop = onBehalfCfop(cfops, {
      kind: "on_behalf_shipment",
      supplierState: "MG",
      recipientState: "mg",
    });

    expect(cfop).toBe("5923");
  });

  it("uses the out-of-state remessa CFOP when the buyer is in another state", () => {
    const cfop = onBehalfCfop(cfops, {
      kind: "on_behalf_shipment",
      supplierState: "MG",
      recipientState: "SP",
    });

    expect(cfop).toBe("6923");
  });

  it("uses the sale CFOPs for the note to the reseller", () => {
    const inState = onBehalfCfop(cfops, {
      kind: "on_behalf_sale",
      supplierState: "SP",
      recipientState: "SP",
    });
    const outOfState = onBehalfCfop(cfops, {
      kind: "on_behalf_sale",
      supplierState: "SP",
      recipientState: "RJ",
    });

    expect([inState, outOfState]).toEqual(["5119", "6119"]);
  });

  it("follows the supplier's own codes, such as 5118 for goods it makes", () => {
    const own = onBehalfCfopsSchema.parse({ saleInState: "5118", saleOutOfState: "6118" });

    const cfop = onBehalfCfop(own, {
      kind: "on_behalf_sale",
      supplierState: "MG",
      recipientState: "BA",
    });

    expect(cfop).toBe("6118");
  });
});

describe("parcelNoteKinds", () => {
  it("reads the direct note or the remessa as the note in the box", () => {
    expect(parcelNoteKinds("box")).toEqual(["direct", "on_behalf_shipment"]);
  });

  it("reads the sale to the reseller on its own", () => {
    expect(parcelNoteKinds("sale")).toEqual(["on_behalf_sale"]);
  });
});

describe("resellerInvoiceRecipient", () => {
  const address = {
    cep: "30130010",
    street: "Avenida Afonso Pena",
    number: "1000",
    complement: "",
    neighborhood: "Centro",
    city: "Belo Horizonte",
    state: "MG" as const,
  };

  it("names the reseller with its CPF and registration address", () => {
    const registration = { fullName: " Ana Souza ", cpf: "111.444.777-35", address };

    const recipient = resellerInvoiceRecipient(registration);

    expect(recipient).toEqual({ name: "Ana Souza", cpf: "11144477735", address });
  });

  it("has no recipient while the CPF is missing", () => {
    expect(resellerInvoiceRecipient({ fullName: "Ana", cpf: null, address })).toBeNull();
  });

  it("has no recipient while the CPF is incomplete", () => {
    expect(resellerInvoiceRecipient({ fullName: "Ana", cpf: "1114447", address })).toBeNull();
  });

  it("has no recipient while the address is missing", () => {
    const registration = { fullName: "Ana", cpf: "11144477735", address: null };

    expect(resellerInvoiceRecipient(registration)).toBeNull();
  });

  it("has no recipient while the name is blank", () => {
    const registration = { fullName: "  ", cpf: "11144477735", address };

    expect(resellerInvoiceRecipient(registration)).toBeNull();
  });
});
