import { randomUUID } from "node:crypto";
import { conflictError } from "@sellbridge/shared/errors";
import { parseProductCsv } from "@sellbridge/shared/product-csv";
import { suggestedTaxDefaults } from "@sellbridge/shared/supplier-fiscal";
import { and, asc, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listings, storeConnections, supplierProducts, suppliers } from "../schema/index.ts";
import { createTestDatabase, createTestTenants, testStoreInput } from "../testing/fixtures.ts";
import { findTargetsNeedingSync, markTargetSynced } from "./listing-sync.ts";
import { createListingWithTargets, markTargetPublished } from "./listings.ts";
import { upsertStoreConnection } from "./stores.ts";
import {
  getSellableCatalogProduct,
  getDirectorySupplier,
  listCatalogProducts,
  listSellableCatalog,
  listActiveSuppliers,
} from "./suppliers.ts";
import {
  getAdminSupplier,
  importSupplierProducts,
  listAdminSupplierProducts,
  listSupplierSellers,
  listAdminCategories,
  previewSupplierProductImport,
  saveAdminSupplier,
  saveAdminSupplierProduct,
  setAdminSupplierActive,
  setAdminSupplierProductActive,
} from "./admin-suppliers.ts";

const database = createTestDatabase();
let supplierId = "";
let otherSupplierId = "";
const supplierInput = {
  name: `Admin teste ${randomUUID()}`,
  niche: "Teste",
  description: "Descrição",
  state: "SP" as const,
  city: "São Paulo",
  logoUrl: null,
  contactEmail: "pedidos@fornecedor-teste.com.br",
  acceptWithinHours: 12,
  dispatchWithinHours: 36,
};
const productValues = {
  sku: "ADMIN-1",
  title: "Produto",
  description: "Descrição",
  costCents: 1290,
  stock: 10,
  suggestedPriceCents: 1990,
  categoryId: null,
  imageUrls: [],
  mercadoLivreAttributes: { BRAND: "Acme", MODEL: "A1" },
};

beforeAll(async () => {
  supplierId = (await saveAdminSupplier(database, supplierInput)).id;
  otherSupplierId = (
    await saveAdminSupplier(database, { ...supplierInput, name: "Outro teste admin" })
  ).id;
});
afterAll(async () => {
  await database.delete(suppliers).where(inArray(suppliers.id, [supplierId, otherSupplierId]));
  await database.$client.end();
});

async function importRows(content: string, targetSupplierId = supplierId) {
  return await importSupplierProducts(database, {
    supplierId: targetSupplierId,
    rows: parseProductCsv(content).rows,
    validatePreview: () => undefined,
  });
}

describe("admin suppliers", () => {
  it("rejects creating a product with negative stock even with an opening count", async () => {
    await expect(
      saveAdminSupplierProduct(database, {
        ...productValues,
        supplierId,
        sku: "NEGATIVE-CREATE",
        stock: -3,
        expectedStock: -3,
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    const stored = await database
      .select()
      .from(supplierProducts)
      .where(
        and(
          eq(supplierProducts.supplierId, supplierId),
          eq(supplierProducts.sku, "NEGATIVE-CREATE"),
        ),
      );
    expect(stored).toEqual([]);
  });

  it("saves where the supplier ships from, with no delivery area", async () => {
    await saveAdminSupplier(database, { ...supplierInput, supplierId, city: "Santos" });
    expect((await getAdminSupplier(database, supplierId)).supplier).toMatchObject({
      state: "SP",
      city: "Santos",
    });
    await saveAdminSupplier(database, { ...supplierInput, supplierId });
  });

  it("lists the shops that sell the supplier, never disconnected ones", async () => {
    const tenants = await createTestTenants(database, 1);
    const [tenantId] = tenants.ids;
    if (tenantId === undefined) {
      throw new Error("tenant não criado");
    }
    try {
      const live = await upsertStoreConnection(database, {
        ...testStoreInput(tenantId, `seller-${tenantId}`),
        supplierId,
      });
      const gone = await upsertStoreConnection(database, {
        ...testStoreInput(tenantId, `gone-${tenantId}`),
        supplierId,
      });
      await database
        .update(storeConnections)
        .set({ status: "disconnected" })
        .where(eq(storeConnections.id, gone.id));
      const sellers = await listSupplierSellers(database, supplierId);
      expect(sellers.map((seller) => seller.storeConnectionId)).toEqual([live.id]);
      expect(sellers[0]).toMatchObject({ tenantId, recentOrders: 0 });
      expect(await listSupplierSellers(database, otherSupplierId)).toEqual([]);
    } finally {
      await tenants.cleanup();
    }
  });

  it("keeps the e-mail for orders and the deadlines, away from the reseller pages", async () => {
    expect((await getAdminSupplier(database, supplierId)).supplier).toMatchObject({
      contactEmail: "pedidos@fornecedor-teste.com.br",
      acceptWithinHours: 12,
      dispatchWithinHours: 36,
    });
    await saveAdminSupplier(database, {
      ...supplierInput,
      supplierId,
      contactEmail: null,
      acceptWithinHours: 6,
    });
    expect((await getAdminSupplier(database, supplierId)).supplier).toMatchObject({
      contactEmail: null,
      acceptWithinHours: 6,
      dispatchWithinHours: 36,
    });
    await saveAdminSupplier(database, { ...supplierInput, supplierId });
    // Only the admin and the order e-mail use the contact: the reseller never sees it.
    const directory = await getDirectorySupplier(database, supplierId);
    const listed = await listActiveSuppliers(database, { search: supplierInput.name });
    for (const supplier of [directory, ...listed]) {
      expect(Object.keys(supplier)).not.toContain("contactEmail");
    }
  });

  it("gives a supplier created without deadlines one day to accept and two to dispatch", async () => {
    const [created] = await database
      .insert(suppliers)
      .values({ name: `Sem prazo ${randomUUID()}`, niche: "Teste", state: "SP", city: "Santos" })
      .returning();
    expect(created).toMatchObject({
      contactEmail: null,
      acceptWithinHours: 24,
      dispatchWithinHours: 48,
    });
    if (created) await database.delete(suppliers).where(eq(suppliers.id, created.id));
  });

  it("refuses an import line whose own ICMS code does not fit the supplier's regime", async () => {
    await database
      .update(suppliers)
      .set({
        fiscalProfile: {
          cnpj: "11222333000181",
          legalName: "Fornecedor Teste Ltda",
          stateRegistration: "ISENTO",
          regime: "simples",
          address: {
            cep: "35500024",
            street: "Rua Goiás",
            number: "120",
            complement: "",
            neighborhood: "Centro",
            city: "Divinópolis",
            state: "MG",
            ibgeCode: "3122306",
          },
          defaults: suggestedTaxDefaults("simples"),
        },
      })
      .where(eq(suppliers.id, supplierId));
    const content = "sku;titulo;custo;estoque;csosn_cst\nICMS-1;Camiseta;12,90;5;00";

    const plan = await previewSupplierProductImport(
      database,
      supplierId,
      parseProductCsv(content).rows,
    );

    await database
      .update(suppliers)
      .set({ fiscalProfile: null })
      .where(eq(suppliers.id, supplierId));
    expect(plan.created).toBe(0);
    expect(plan.errors[0]?.reason).toContain("CSOSN");
  });

  it("takes a product off sale when the team erases its NCM", async () => {
    const fiscal = {
      ncm: "61091000",
      origin: 0,
      unit: "UN" as const,
      cest: null,
      netWeightGrams: 300,
      cfopInState: null,
      cfopOutOfState: null,
      icmsCode: null,
      pisCofinsCst: null,
    };
    const created = await saveAdminSupplierProduct(database, {
      supplierId,
      ...productValues,
      sku: "ADMIN-FISCAL-1",
      fiscal,
    });

    const updated = await saveAdminSupplierProduct(database, {
      supplierId,
      ...productValues,
      sku: "ADMIN-FISCAL-1",
      productId: created.id,
      fiscal: { ...fiscal, ncm: null },
    });

    await database.delete(supplierProducts).where(eq(supplierProducts.id, created.id));
    expect(created.reviewStatus).toBe("approved");
    expect(updated.reviewStatus).toBe("draft");
  });

  it("saves a new product without any weight as a draft and takes it off sale when the weight is erased", async () => {
    const fiscal = {
      ncm: "61091000",
      origin: 0,
      unit: "UN" as const,
      cest: null,
      netWeightGrams: null,
      cfopInState: null,
      cfopOutOfState: null,
      icmsCode: null,
      pisCofinsCst: null,
    };
    const withoutWeight = await saveAdminSupplierProduct(database, {
      supplierId,
      ...productValues,
      sku: "ADMIN-WEIGHT-0",
      fiscal,
    });
    const created = await saveAdminSupplierProduct(database, {
      supplierId,
      ...productValues,
      sku: "ADMIN-WEIGHT-1",
      fiscal: { ...fiscal, netWeightGrams: 300 },
    });

    const updated = await saveAdminSupplierProduct(database, {
      supplierId,
      ...productValues,
      sku: "ADMIN-WEIGHT-1",
      productId: created.id,
      fiscal,
    });

    await database
      .delete(supplierProducts)
      .where(inArray(supplierProducts.id, [withoutWeight.id, created.id]));
    expect(withoutWeight.reviewStatus).toBe("draft");
    expect(created.reviewStatus).toBe("approved");
    expect(updated.reviewStatus).toBe("draft");
  });

  it("puts a team draft on sale once the team fills in its weight, and lists what a draft misses", async () => {
    const fiscal = {
      ncm: "61091000",
      origin: 0,
      unit: "UN" as const,
      cest: null,
      netWeightGrams: null,
      cfopInState: null,
      cfopOutOfState: null,
      icmsCode: null,
      pisCofinsCst: null,
    };
    const draft = await saveAdminSupplierProduct(database, {
      supplierId,
      ...productValues,
      sku: "ADMIN-DRAFT-FILLED",
      fiscal,
    });
    const listed = await listAdminSupplierProducts(database, supplierId, "ADMIN-DRAFT-FILLED", {
      page: 1,
      pageSize: 10,
    });

    const filled = await saveAdminSupplierProduct(database, {
      supplierId,
      ...productValues,
      sku: "ADMIN-DRAFT-FILLED",
      productId: draft.id,
      fiscal: { ...fiscal, netWeightGrams: 300 },
    });

    await database.delete(supplierProducts).where(eq(supplierProducts.id, draft.id));
    expect(draft.reviewStatus).toBe("draft");
    expect(listed.items[0]?.missingForSale).toEqual(["peso"]);
    expect(filled.reviewStatus).toBe("approved");
    expect(filled.submittedAt).not.toBeNull();
  });

  it("leaves a supplier's own panel draft as a draft when the team edits it", async () => {
    const [panelDraft] = await database
      .insert(supplierProducts)
      .values({ supplierId, ...productValues, sku: "ADMIN-PANEL-DRAFT", reviewStatus: "draft" })
      .returning();
    if (panelDraft === undefined) {
      throw new Error("panel draft was not inserted");
    }

    const edited = await saveAdminSupplierProduct(database, {
      supplierId,
      ...productValues,
      sku: "ADMIN-PANEL-DRAFT",
      title: "Produto editado pela equipe",
      productId: panelDraft.id,
    });

    await database.delete(supplierProducts).where(eq(supplierProducts.id, panelDraft.id));
    expect(edited.reviewStatus).toBe("draft");
  });

  it("leaves a complete panel draft under the rule as a draft when the team edits it", async () => {
    // The panel creates every supplier product with the rule flags set.
    const [panelDraft] = await database
      .insert(supplierProducts)
      .values({
        supplierId,
        ...productValues,
        sku: "ADMIN-PANEL-COMPLETE",
        reviewStatus: "draft",
        fiscalRequired: true,
        weightRequired: true,
        fiscal: { ncm: "61091000", origin: 0, unit: "UN", netWeightGrams: 300 },
      })
      .returning();
    if (panelDraft === undefined) {
      throw new Error("panel draft was not inserted");
    }

    const edited = await saveAdminSupplierProduct(database, {
      supplierId,
      ...productValues,
      sku: "ADMIN-PANEL-COMPLETE",
      title: "Produto editado pela equipe",
      productId: panelDraft.id,
    });
    const [listed] = (
      await listAdminSupplierProducts(database, supplierId, "ADMIN-PANEL-COMPLETE", {
        page: 1,
        pageSize: 10,
      })
    ).items;

    await database.delete(supplierProducts).where(eq(supplierProducts.id, panelDraft.id));
    expect(edited.reviewStatus).toBe("draft");
    expect(listed?.missingForSale).toEqual([]);
  });

  it("refuses a team-saved product whose own ICMS code does not fit the supplier's regime", async () => {
    await database
      .update(suppliers)
      .set({
        fiscalProfile: {
          cnpj: "11222333000181",
          legalName: "Fornecedor Teste Ltda",
          stateRegistration: "ISENTO",
          regime: "simples",
          address: {
            cep: "35500024",
            street: "Rua Goiás",
            number: "120",
            complement: "",
            neighborhood: "Centro",
            city: "Divinópolis",
            state: "MG",
            ibgeCode: "3122306",
          },
          defaults: suggestedTaxDefaults("simples"),
        },
      })
      .where(eq(suppliers.id, supplierId));

    const refusal = await saveAdminSupplierProduct(database, {
      supplierId,
      ...productValues,
      sku: "ADMIN-ICMS-1",
      fiscal: {
        ncm: "61091000",
        origin: 0,
        unit: "UN",
        cest: null,
        netWeightGrams: null,
        cfopInState: null,
        cfopOutOfState: null,
        icmsCode: "00",
        pisCofinsCst: null,
      },
    }).catch((error: unknown) => error);

    await database
      .update(suppliers)
      .set({ fiscalProfile: null })
      .where(eq(suppliers.id, supplierId));
    expect(refusal).toMatchObject({ message: expect.stringContaining("CSOSN") });
  });

  it("updates the product whose numeric SKU lost its leading zeros in a spreadsheet", async () => {
    await importRows("sku;titulo;custo;estoque\n00777;Zeros;10,00;5");
    const content = "sku;titulo;custo;estoque\n777;Zeros atualizado;11,00;6";

    const preview = await previewSupplierProductImport(
      database,
      supplierId,
      parseProductCsv(content).rows,
    );
    await importRows(content);
    const stored = await database
      .select({ sku: supplierProducts.sku, title: supplierProducts.title })
      .from(supplierProducts)
      .where(
        and(
          eq(supplierProducts.supplierId, supplierId),
          inArray(supplierProducts.sku, ["777", "00777"]),
        ),
      );

    expect(preview).toMatchObject({ created: 0, updated: 1, newSkus: [] });
    expect(preview.notices).toEqual([
      { line: 2, reason: expect.stringContaining('"777" lido como "00777"') },
    ]);
    expect(stored).toEqual([{ sku: "00777", title: "Zeros atualizado" }]);
  });

  it("keeps two lines that differ only in leading zeros as separate products", async () => {
    await importRows("sku;titulo;custo;estoque\n00778;Zeros;10,00;5");
    const content = "sku;titulo;custo;estoque\n778;Sem zeros;11,00;6\n0778;Um zero;12,00;7";

    const result = await importRows(content);
    const stored = await database
      .select({ sku: supplierProducts.sku, title: supplierProducts.title })
      .from(supplierProducts)
      .where(
        and(
          eq(supplierProducts.supplierId, supplierId),
          inArray(supplierProducts.sku, ["778", "0778", "00778"]),
        ),
      )
      .orderBy(asc(supplierProducts.sku));

    expect(result).toMatchObject({ created: 2, updated: 0 });
    expect(stored).toEqual([
      { sku: "00778", title: "Zeros" },
      { sku: "0778", title: "Um zero" },
      { sku: "778", title: "Sem zeros" },
    ]);
  });

  it("does not drop the leading zeros a line brings to match a shorter stored SKU", async () => {
    await importRows("sku;titulo;custo;estoque\n779;Sem zeros;10,00;5");
    const content = "sku;titulo;custo;estoque\n00779;Com zeros;11,00;6";

    const preview = await previewSupplierProductImport(
      database,
      supplierId,
      parseProductCsv(content).rows,
    );

    expect(preview).toMatchObject({ created: 1, updated: 0, newSkus: ["00779"], notices: [] });
  });

  it("previews and upserts by supplier/SKU while retaining ids and suggested prices", async () => {
    const original = await saveAdminSupplierProduct(database, { supplierId, ...productValues });
    const content = "sku;titulo;custo;estoque\nADMIN-1;Atualizado;12.90;20\nADMIN-2;Novo;3,50;5";
    expect(
      await previewSupplierProductImport(database, supplierId, parseProductCsv(content).rows),
    ).toMatchObject({ created: 1, updated: 1, errors: [] });
    expect(await importRows(content)).toMatchObject({ created: 1, updated: 1, pausedTargets: 0 });
    const result = await listAdminSupplierProducts(database, supplierId, "ADMIN-1", {
      page: 1,
      pageSize: 20,
    });
    expect(result.items[0]).toMatchObject({
      id: original.id,
      title: "Atualizado",
      stock: 20,
      costCents: 1290,
      suggestedPriceCents: 1990,
      mercadoLivreAttributes: productValues.mercadoLivreAttributes,
    });
    await importRows(content, otherSupplierId);
    const other = await listAdminSupplierProducts(database, otherSupplierId, "ADMIN-1", {
      page: 1,
      pageSize: 20,
    });
    expect(other.items[0]?.id).not.toBe(original.id);
  });

  it("rejects duplicate SKUs on manual save and products belonging to another supplier", async () => {
    await expect(
      saveAdminSupplierProduct(database, { supplierId, ...productValues }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    const [product] = await database
      .select()
      .from(supplierProducts)
      .where(and(eq(supplierProducts.supplierId, supplierId), eq(supplierProducts.sku, "ADMIN-1")));
    if (!product) {
      throw new Error("produto de teste ausente");
    }
    await expect(
      saveAdminSupplierProduct(database, {
        supplierId: otherSupplierId,
        productId: product.id,
        ...productValues,
        sku: "MISSING",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      setAdminSupplierProductActive(database, {
        supplierId: otherSupplierId,
        productId: product.id,
        active: false,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("accepts a category by its display name in any case", async () => {
    const categoryList = await listAdminCategories(database);
    const beauty = categoryList.find((category) => category.slug === "beleza");
    if (beauty === undefined) {
      throw new Error("Expected the built-in beleza category");
    }
    const rows = parseProductCsv(
      `sku;titulo;custo;estoque;categoria\nBY-NAME;Shampoo;10;1; ${beauty.name.toUpperCase()} `,
    ).rows;

    const plan = await previewSupplierProductImport(database, supplierId, rows);

    expect(plan.errors).toEqual([]);
    expect(plan.products[0]?.categoryId).toBe(beauty.id);
  });

  it("imports a row whose category does not exist without a category, with a notice", async () => {
    const rows = parseProductCsv(
      "sku;titulo;custo;estoque;categoria\nUNKNOWN-NAME;Base líquida;10;1;Cosméticos",
    ).rows;

    const plan = await previewSupplierProductImport(database, supplierId, rows);

    expect(plan.errors).toEqual([]);
    expect(plan.created).toBe(1);
    expect(plan.products[0]?.categoryId).toBeNull();
    expect(plan.notices).toEqual([
      { line: 2, reason: expect.stringContaining('A categoria "Cosméticos" não existe') },
    ]);
  });

  it("tells an updated product with an unknown category that it keeps its current one", async () => {
    await importRows("sku;titulo;custo;estoque;categoria\nKEEPS-CATEGORY;Shampoo;10;1;beleza");
    const rows = parseProductCsv(
      "sku;titulo;custo;estoque;categoria\nKEEPS-CATEGORY;Shampoo;10;1;Cosméticos",
    ).rows;

    const plan = await previewSupplierProductImport(database, supplierId, rows);
    await database
      .delete(supplierProducts)
      .where(
        and(
          eq(supplierProducts.supplierId, supplierId),
          eq(supplierProducts.sku, "KEEPS-CATEGORY"),
        ),
      );

    expect(plan.products[0]?.categoryId).not.toBeNull();
    expect(plan.notices).toEqual([
      { line: 2, reason: expect.stringContaining("continua com a categoria que já tinha") },
    ]);
  });

  it("does not apply any row when one has an error or confirmation is stale", async () => {
    const simplesProfile = {
      cnpj: "11222333000181",
      legalName: "Fornecedor Teste Ltda",
      stateRegistration: "ISENTO",
      regime: "simples" as const,
      address: {
        cep: "35500024",
        street: "Rua Goiás",
        number: "120",
        complement: "",
        neighborhood: "Centro",
        city: "Divinópolis",
        state: "MG",
        ibgeCode: "3122306",
      },
      defaults: suggestedTaxDefaults("simples"),
    };
    await database
      .update(suppliers)
      .set({ fiscalProfile: simplesProfile })
      .where(eq(suppliers.id, supplierId));
    const rows = parseProductCsv(
      "sku;titulo;custo;estoque;csosn_cst\nBLOCKED;Novo;1;1;00\nBLOCKED-OK;Novo;1;1;",
    ).rows;

    const plan = await previewSupplierProductImport(database, supplierId, rows);
    const refusal = await importSupplierProducts(database, {
      supplierId,
      rows,
      validatePreview: () => undefined,
    }).catch((error: unknown) => error);
    await database
      .update(suppliers)
      .set({ fiscalProfile: null })
      .where(eq(suppliers.id, supplierId));

    expect(plan.errors.map((error) => error.line)).toEqual([2]);
    expect(refusal).toMatchObject({ code: "VALIDATION" });
    await expect(
      importSupplierProducts(database, {
        supplierId,
        rows: parseProductCsv("sku;titulo;custo;estoque\nBLOCKED;Novo;1;1").rows,
        validatePreview: () => {
          throw conflictError("Prévia desatualizada");
        },
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(
      (await listAdminSupplierProducts(database, supplierId, "BLOCKED", { page: 1, pageSize: 20 }))
        .total,
    ).toBe(0);
  });

  it("rolls back a failing bulk upsert completely", async () => {
    const rows = parseProductCsv(
      "sku;titulo;custo;estoque\nADMIN-1;Não deve persistir;99;1\nROLLBACK;Novo;1;1",
    ).rows;
    const duplicated = rows[1];
    if (!duplicated) {
      throw new Error("linha de teste ausente");
    }
    await expect(
      importSupplierProducts(database, {
        supplierId,
        rows: [...rows, duplicated],
        validatePreview: () => undefined,
      }),
    ).rejects.toThrow(/Failed query/);
    const products = await listAdminSupplierProducts(database, supplierId, undefined, {
      page: 1,
      pageSize: 20,
    });
    expect(products.items.find((product) => product.sku === "ADMIN-1")?.title).toBe("Atualizado");
    expect(products.items.some((product) => product.sku === "ROLLBACK")).toBe(false);
  });

  it("never undoes sales that moved the count while the form was open", async () => {
    const product = await saveAdminSupplierProduct(database, {
      supplierId,
      ...productValues,
      sku: "LIVE-COUNT",
    });
    const stockOf = async () =>
      (
        await database
          .select({ stock: supplierProducts.stock })
          .from(supplierProducts)
          .where(eq(supplierProducts.id, product.id))
      )[0]?.stock;
    const edit = (stock: number, title: string) =>
      saveAdminSupplierProduct(database, {
        supplierId,
        productId: product.id,
        ...productValues,
        sku: "LIVE-COUNT",
        title,
        stock,
        expectedStock: 10,
      });
    // The form opened at 10; the supplier shipped 2 meanwhile.
    await database
      .update(supplierProducts)
      .set({ stock: 8 })
      .where(eq(supplierProducts.id, product.id));

    // Only the title changed: the live count stays.
    await edit(10, "Novo título");
    expect(await stockOf()).toBe(8);
    // A new count typed over a count that moved is refused.
    await expect(edit(15, "Outro título")).rejects.toMatchObject({
      code: "CONFLICT",
      message: expect.stringContaining("O estoque deste produto mudou"),
    });
    expect(await stockOf()).toBe(8);
    // Reopened at the live count, the new count is saved.
    await saveAdminSupplierProduct(database, {
      supplierId,
      productId: product.id,
      ...productValues,
      sku: "LIVE-COUNT",
      stock: 15,
      expectedStock: 8,
    });
    expect(await stockOf()).toBe(15);
  });

  it("refuses a cost or suggested price above what a listing may cost", async () => {
    const { adminProductValuesSchema } = await import("@sellbridge/shared/schemas");
    const atLimit = { ...productValues, costCents: 100_000_000, suggestedPriceCents: 100_000_000 };
    expect(adminProductValuesSchema.safeParse(atLimit).success).toBe(true);
    expect(adminProductValuesSchema.safeParse({ ...atLimit, costCents: 100_000_001 }).success).toBe(
      false,
    );
    expect(
      adminProductValuesSchema.safeParse({ ...atLimit, suggestedPriceCents: 100_000_001 }).success,
    ).toBe(false);
  });

  it("keeps a new product imported without a category as a draft", async () => {
    const header = "sku;titulo;custo;estoque;categoria;ncm;origem;unidade;peso_liquido_g";
    await importRows(`${header}
CAT-COMPLETE;Produto completo;10;1;beleza;61091000;0;UN;300
CAT-UNKNOWN;Produto completo;10;1;Cosméticos;61091000;0;UN;300`);

    const rows = await database
      .select({ sku: supplierProducts.sku, reviewStatus: supplierProducts.reviewStatus })
      .from(supplierProducts)
      .where(
        and(
          eq(supplierProducts.supplierId, supplierId),
          inArray(supplierProducts.sku, ["CAT-COMPLETE", "CAT-UNKNOWN"]),
        ),
      );
    await database
      .delete(supplierProducts)
      .where(
        and(
          eq(supplierProducts.supplierId, supplierId),
          inArray(supplierProducts.sku, ["CAT-COMPLETE", "CAT-UNKNOWN"]),
        ),
      );

    const statusBySku = new Map(rows.map((row) => [row.sku, row.reviewStatus]));
    expect(statusBySku.get("CAT-COMPLETE")).not.toBe("draft");
    expect(statusBySku.get("CAT-UNKNOWN")).toBe("draft");
  });

  it("creates CSV products with their Mercado Livre attributes and merges them on update", async () => {
    const header = "sku;titulo;custo;estoque;marca;modelo;gtin;peso_g";
    await importRows(`${header}
ATTR-1;Com atributos;12,90;5;Passo Leve;PL-200;7891234567895;850`);
    const created = await listAdminSupplierProducts(database, supplierId, "ATTR-1", {
      page: 1,
      pageSize: 20,
    });
    expect(created.items[0]?.mercadoLivreAttributes).toEqual({
      BRAND: "Passo Leve",
      MODEL: "PL-200",
      GTIN: "7891234567895",
      SELLER_PACKAGE_WEIGHT: "850 g",
    });

    // Blank cells keep the value; a filled one replaces it.
    await importRows(`${header}
ATTR-1;Com atributos;12,90;5;;PL-300;;`);
    const updated = await listAdminSupplierProducts(database, supplierId, "ATTR-1", {
      page: 1,
      pageSize: 20,
    });
    expect(updated.items[0]?.mercadoLivreAttributes).toEqual({
      BRAND: "Passo Leve",
      MODEL: "PL-300",
      GTIN: "7891234567895",
      SELLER_PACKAGE_WEIGHT: "850 g",
    });
  });

  it("keeps the description and images when their CSV cells are blank", async () => {
    const header = "sku;titulo;descricao;custo;estoque;imagens";
    await importRows(`${header}
KEEP-1;Com descrição;Algodão penteado;12,90;5;https://example.com/a.jpg|https://example.com/b.jpg`);

    await importRows(`${header}
KEEP-1;Com descrição;;13,90;6;`);

    const updated = await listAdminSupplierProducts(database, supplierId, "KEEP-1", {
      page: 1,
      pageSize: 20,
    });
    expect(updated.items[0]).toMatchObject({
      description: "Algodão penteado",
      imageUrls: ["https://example.com/a.jpg", "https://example.com/b.jpg"],
      costCents: 1390,
      stock: 6,
    });
  });

  it("preserves an inactive product when the CSV omits its active flag", async () => {
    const product = await saveAdminSupplierProduct(database, {
      supplierId,
      ...productValues,
      sku: "INACTIVE",
    });
    await setAdminSupplierProductActive(database, {
      supplierId,
      productId: product.id,
      active: false,
    });
    await importRows("sku;titulo;custo;estoque\nINACTIVE;Atualizado;12,90;5");
    const imported = await listAdminSupplierProducts(database, supplierId, "INACTIVE", {
      page: 1,
      pageSize: 20,
    });
    expect(imported.items[0]).toMatchObject({ id: product.id, active: false, stock: 5 });
  });

  it("never undoes a sale when the admin saves a product opened before it", async () => {
    const product = await saveAdminSupplierProduct(database, {
      supplierId,
      ...productValues,
      sku: `SHELF-${randomUUID().slice(0, 8)}`,
    });
    // A shipment takes one unit off the shelf while the admin's form is open.
    await database
      .update(supplierProducts)
      .set({ stock: product.stock - 1 })
      .where(eq(supplierProducts.id, product.id));

    const renamed = await saveAdminSupplierProduct(database, {
      supplierId,
      ...productValues,
      sku: product.sku,
      title: "Título corrigido",
      productId: product.id,
      expectedStock: product.stock,
    });
    expect(renamed).toMatchObject({ title: "Título corrigido", stock: product.stock - 1 });

    await expect(
      saveAdminSupplierProduct(database, {
        supplierId,
        ...productValues,
        sku: product.sku,
        stock: 40,
        productId: product.id,
        expectedStock: product.stock,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("hides inactive suppliers/products, keeps published listings and syncs zero stock", async () => {
    const tenants = await createTestTenants(database, 1);
    const [tenantId] = tenants.ids;
    if (!tenantId) {
      throw new Error("tenant de teste ausente");
    }
    const product = await saveAdminSupplierProduct(database, {
      supplierId,
      ...productValues,
      sku: "LIVE",
    });
    try {
      const store = await upsertStoreConnection(
        database,
        testStoreInput(tenantId, "admin-sync-test"),
      );
      const listing = await createListingWithTargets(
        database,
        tenantId,
        {
          supplierProductId: product.id,
          title: "Publicado",
          description: "Descrição",
          priceCents: 1990,
        },
        [store.id],
      );
      const [targetId] = listing.targetIds;
      if (!targetId) {
        throw new Error("destino de teste ausente");
      }
      await markTargetPublished(database, targetId, {
        externalId: "ADMIN-LIVE",
        externalUrl: "https://example.com/live",
      });
      await markTargetSynced(database, targetId, { stock: 10, priceCents: 1990 });
      await setAdminSupplierProductActive(database, {
        supplierId,
        productId: product.id,
        active: false,
      });
      await expect(getSellableCatalogProduct(database, product.id)).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
      await setAdminSupplierActive(database, supplierId, false);
      expect(
        (await listActiveSuppliers(database, {})).some((supplier) => supplier.id === supplierId),
      ).toBe(false);
      await expect(getDirectorySupplier(database, supplierId)).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
      expect(
        (
          await listCatalogProducts(
            database,
            supplierId,
            { sort: "title" },
            { page: 1, pageSize: 20 },
          )
        ).total,
      ).toBe(0);
      expect(
        (
          await listSellableCatalog(
            database,
            tenantId,
            { supplierId, sort: "title" },
            { page: 1, pageSize: 20 },
          )
        ).total,
      ).toBe(0);
      await importRows("sku;titulo;custo;estoque;ativo\nLIVE;Atualizado;15,90;30;nao");
      expect(
        (await findTargetsNeedingSync(database, 10_000)).find(
          (target) => target.targetId === targetId,
        ),
      ).toMatchObject({ stock: 0, priceCents: 1990 });
      expect(
        await database.select().from(listings).where(eq(listings.id, listing.listingId)),
      ).toHaveLength(1);
    } finally {
      await tenants.cleanup();
      await setAdminSupplierActive(database, supplierId, true);
    }
  });
});
