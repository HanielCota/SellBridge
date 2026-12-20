import { randomUUID } from "node:crypto";
import { hasErrorCode } from "@sellbridge/shared/errors";
import { EMPTY_PRODUCT_FISCAL } from "@sellbridge/shared/product-fiscal";
import type { ProductExportSource } from "@sellbridge/shared/supplier-panel-export";
import { suggestedTaxDefaults } from "@sellbridge/shared/supplier-fiscal";
import { SUPPLIER_TEXT_CONTACT_REFUSED } from "@sellbridge/shared/schemas";
import type {
  CatalogDraftValues,
  CatalogListSearch,
} from "@sellbridge/shared/supplier-panel-catalog-schemas";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { categories, supplierProducts, suppliers } from "../schema/index.ts";
import { createTestDatabase } from "../testing/fixtures.ts";
import { saveAdminSupplier, saveAdminSupplierProduct } from "./admin-suppliers.ts";
import {
  countSupplierPanelDrafts,
  getSupplierPanelProduct,
  listSupplierPanelProducts,
  supplierCatalogExportBatches,
} from "./supplier-panel-catalog.ts";
import {
  approveSupplierPanelProduct,
  rejectSupplierPanelProduct,
  saveSupplierPanelDraft,
  submitSupplierPanelProduct,
} from "./supplier-panel-catalog-writes.ts";

const database = createTestDatabase();
let supplierId = "";
let otherSupplierId = "";
let categoryId = "";
const REVIEWER = "admin-user-id";
const LIST: CatalogListSearch = {
  status: "all",
  query: undefined,
  sort: "updatedAt",
  direction: "desc",
  fiscal: "all",
  page: 1,
  pageSize: 25,
};

function readyValues(sku: string): CatalogDraftValues {
  return {
    sku,
    title: "Camiseta básica algodão - Preta",
    description: "Algodão",
    costCents: 2500,
    suggestedPriceCents: 4990,
    stock: 8,
    categoryId,
    imageUrls: ["https://imagens.test/1.jpg"],
    mercadoLivreAttributes: { SELLER_PACKAGE_WEIGHT: "300" },
    fiscal: { ...EMPTY_PRODUCT_FISCAL, ncm: "61091000", origin: 0, unit: "UN" },
  };
}

const FISCAL_PROFILE = {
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
    state: "MG" as const,
    ibgeCode: "3122306",
  },
  defaults: suggestedTaxDefaults("simples"),
};

async function setFiscalProfile(profile: typeof FISCAL_PROFILE | null) {
  await database
    .update(suppliers)
    .set({ fiscalProfile: profile })
    .where(eq(suppliers.id, supplierId));
}

/** A complete product still waiting in the review queue that publishing replaced on 2026-11-04. */
async function legacyInReview(sku: string) {
  const productId = randomUUID();
  await saveSupplierPanelDraft(database, { supplierId, productId, values: readyValues(sku) });
  await database
    .update(supplierProducts)
    .set({ reviewStatus: "in_review", submittedAt: new Date() })
    .where(eq(supplierProducts.id, productId));
  return await getSupplierPanelProduct(database, { supplierId, productId });
}

async function caught(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return undefined;
}

async function expectAppError(
  promise: Promise<unknown>,
  code: "CONFLICT" | "VALIDATION" | "NOT_FOUND",
) {
  const error = await caught(promise);
  expect(hasErrorCode(error, code)).toBe(true);
  return error;
}

beforeAll(async () => {
  const supplier = {
    name: `Painel catálogo ${randomUUID()}`,
    niche: "Teste",
    description: "",
    state: "SP" as const,
    city: "São Paulo",
    logoUrl: null,
    contactEmail: null,
    acceptWithinHours: 24,
    dispatchWithinHours: 48,
  };
  supplierId = (await saveAdminSupplier(database, supplier)).id;
  otherSupplierId = (await saveAdminSupplier(database, { ...supplier, name: "Outro painel" })).id;
  const [category] = await database
    .insert(categories)
    .values({ name: "Painel teste", slug: `painel-${randomUUID()}` })
    .returning();
  categoryId = category?.id ?? "";
});

// The suppliers and the "Painel teste" category used to stay in the database after each run and
// showed up in the supplier form's category list during demos.
afterAll(async () => {
  const testSuppliers = [supplierId, otherSupplierId];
  await database
    .delete(supplierProducts)
    .where(inArray(supplierProducts.supplierId, testSuppliers));
  await database.delete(suppliers).where(inArray(suppliers.id, testSuppliers));
  await database.delete(categories).where(eq(categories.id, categoryId));
});

describe("saveSupplierPanelDraft", () => {
  it("rejects a new draft with a fabricated negative opening count", async () => {
    const productId = randomUUID();
    await expectAppError(
      saveSupplierPanelDraft(database, {
        supplierId,
        productId,
        expectedStock: -3,
        values: { ...readyValues("NEGATIVE-CREATE"), stock: -3 },
      }),
      "VALIDATION",
    );
    const stored = await database
      .select()
      .from(supplierProducts)
      .where(eq(supplierProducts.id, productId));
    expect(stored).toEqual([]);
  });

  it("keeps a negative shelf editable without overwriting later sales", async () => {
    const productId = randomUUID();
    const values = readyValues("NEGATIVE-EDIT");
    await saveSupplierPanelDraft(database, { supplierId, productId, values });
    await database
      .update(supplierProducts)
      .set({ stock: -3 })
      .where(eq(supplierProducts.id, productId));
    const opened = await getSupplierPanelProduct(database, { supplierId, productId });
    await database
      .update(supplierProducts)
      .set({ stock: -4 })
      .where(eq(supplierProducts.id, productId));
    const current = await getSupplierPanelProduct(database, { supplierId, productId });
    const saved = await saveSupplierPanelDraft(database, {
      supplierId,
      productId,
      expectedUpdatedAt: current.updatedAt.toISOString(),
      expectedStock: opened.stock,
      values: { ...values, stock: opened.stock, title: "Updated title" },
    });
    expect(saved.title).toBe("Updated title");
    expect(saved.stock).toBe(-4);
  });

  it("creates a draft once under the form's id, even when the autosave is retried", async () => {
    const productId = randomUUID();
    const input = { supplierId, productId, values: { ...readyValues("DRAFT-1"), title: "" } };
    const first = await saveSupplierPanelDraft(database, input);
    const retried = await saveSupplierPanelDraft(database, input);
    expect(first.reviewStatus).toBe("draft");
    expect(retried.updatedAt).toEqual(first.updatedAt);
    expect(first.completeness.blocking.map((issue) => issue.field)).toEqual(["title"]);
  });

  it("stores the Mercado Livre category and keeps it when an edit does not carry it", async () => {
    const productId = randomUUID();
    const created = await saveSupplierPanelDraft(database, {
      supplierId,
      productId,
      values: readyValues("DRAFT-ML"),
    });

    const chosen = await saveSupplierPanelDraft(database, {
      supplierId,
      productId,
      expectedUpdatedAt: created.updatedAt.toISOString(),
      values: {
        ...readyValues("DRAFT-ML"),
        mercadoLivreCategoryId: "MLB7022",
        mercadoLivreCategoryName: "Bolsas",
      },
    });
    const edited = await saveSupplierPanelDraft(database, {
      supplierId,
      productId,
      expectedUpdatedAt: chosen.updatedAt.toISOString(),
      values: { ...readyValues("DRAFT-ML"), title: "Bolsinha infantil preta com alça" },
    });

    expect(chosen).toMatchObject({
      mercadoLivreCategoryId: "MLB7022",
      mercadoLivreCategoryName: "Bolsas",
    });
    expect(edited).toMatchObject({
      title: "Bolsinha infantil preta com alça",
      mercadoLivreCategoryId: "MLB7022",
    });
  });

  it("stores warranty, video, made-to-order time and carrier-only", async () => {
    const productId = randomUUID();

    const saved = await saveSupplierPanelDraft(database, {
      supplierId,
      productId,
      values: {
        ...readyValues("DRAFT-TERMS"),
        warrantyType: "factory",
        warrantyDays: 365,
        videoUrl: "https://youtu.be/abc123DEF45",
        madeToOrderDays: 5,
        carrierOnly: true,
      },
    });

    expect(saved).toMatchObject({
      warrantyType: "factory",
      warrantyDays: 365,
      videoUrl: "https://youtu.be/abc123DEF45",
      madeToOrderDays: 5,
      carrierOnly: true,
    });
  });

  it("refuses an edit over a version the form never saw, but accepts a retried save", async () => {
    const productId = randomUUID();
    const created = await saveSupplierPanelDraft(database, {
      supplierId,
      productId,
      values: readyValues("DRAFT-2"),
    });
    const expectedUpdatedAt = created.updatedAt.toISOString();
    const edit = { supplierId, productId, expectedUpdatedAt };
    const saved = await saveSupplierPanelDraft(database, {
      ...edit,
      values: { ...readyValues("DRAFT-2"), title: "Primeira edição do título" },
    });
    const retried = await saveSupplierPanelDraft(database, {
      ...edit,
      values: { ...readyValues("DRAFT-2"), title: "Primeira edição do título" },
    });
    expect(retried.updatedAt).toEqual(saved.updatedAt);
    await expectAppError(
      saveSupplierPanelDraft(database, {
        ...edit,
        values: { ...readyValues("DRAFT-2"), title: "Edição de outra aba" },
      }),
      "CONFLICT",
    );
  });

  it("does not write back a shelf count that sales moved after the form opened", async () => {
    const productId = randomUUID();
    const created = await saveSupplierPanelDraft(database, {
      supplierId,
      productId,
      values: readyValues("DRAFT-3"),
    });
    await database
      .update(supplierProducts)
      .set({ stock: 5 })
      .where(eq(supplierProducts.id, productId));
    const current = await getSupplierPanelProduct(database, { supplierId, productId });
    const kept = await saveSupplierPanelDraft(database, {
      supplierId,
      productId,
      expectedUpdatedAt: current.updatedAt.toISOString(),
      expectedStock: created.stock,
      values: { ...readyValues("DRAFT-3"), description: "Nova descrição" },
    });
    expect(kept.stock).toBe(5);
    await expectAppError(
      saveSupplierPanelDraft(database, {
        supplierId,
        productId,
        expectedUpdatedAt: kept.updatedAt.toISOString(),
        expectedStock: created.stock,
        values: { ...readyValues("DRAFT-3"), stock: 20 },
      }),
      "CONFLICT",
    );
  });

  it("refuses a SKU the supplier already uses, an unknown category and another supplier's id", async () => {
    expect.assertions(3);
    await saveAdminSupplierProduct(database, { supplierId, ...readyValues("TAKEN") });
    await expectAppError(
      saveSupplierPanelDraft(database, {
        supplierId,
        productId: randomUUID(),
        values: readyValues("TAKEN"),
      }),
      "CONFLICT",
    );
    await expectAppError(
      saveSupplierPanelDraft(database, {
        supplierId,
        productId: randomUUID(),
        values: { ...readyValues("NO-CATEGORY"), categoryId: randomUUID() },
      }),
      "VALIDATION",
    );
    const foreign = await saveSupplierPanelDraft(database, {
      supplierId: otherSupplierId,
      productId: randomUUID(),
      values: readyValues("FOREIGN"),
    });
    await expectAppError(
      saveSupplierPanelDraft(database, {
        supplierId,
        productId: foreign.id,
        values: readyValues("MINE"),
      }),
      "NOT_FOUND",
    );
  });

  it("points a SKU held by a deleted product to Excluídos", async () => {
    const removed = await saveAdminSupplierProduct(database, {
      supplierId,
      ...readyValues("REMOVED-SKU"),
    });
    await database
      .update(supplierProducts)
      .set({ active: false, removedAt: new Date("2026-12-18T12:00:00Z") })
      .where(eq(supplierProducts.id, removed.id));

    const error = await expectAppError(
      saveSupplierPanelDraft(database, {
        supplierId,
        productId: randomUUID(),
        values: readyValues("REMOVED-SKU"),
      }),
      "CONFLICT",
    );

    expect(error).toMatchObject({ message: expect.stringContaining("Excluídos") });
  });
});

describe("review flow", () => {
  // Texts saved before the contact rule (or written past the form) are checked again here.
  it("refuses to submit or approve a product whose saved texts carry a contact", async () => {
    const productId = randomUUID();
    await saveSupplierPanelDraft(database, {
      supplierId,
      productId,
      values: readyValues("CONTACT"),
    });
    await database
      .update(supplierProducts)
      .set({ description: "Compre direto: WhatsApp 11 98765-4321" })
      .where(eq(supplierProducts.id, productId));
    const refused = await expectAppError(
      submitSupplierPanelProduct(database, { supplierId, productId }),
      "VALIDATION",
    );
    expect(String(refused)).toContain(SUPPLIER_TEXT_CONTACT_REFUSED);

    const submitted = await legacyInReview("CONTACT-2");
    await database
      .update(supplierProducts)
      .set({ mercadoLivreAttributes: { BRAND: "insta: atelie.moda" } })
      .where(eq(supplierProducts.id, submitted.id));
    await expectAppError(
      approveSupplierPanelProduct(database, {
        supplierId,
        productId: submitted.id,
        reviewerId: REVIEWER,
      }),
      "VALIDATION",
    );
  });

  it("refuses to submit a draft with blocking issues", async () => {
    const productId = randomUUID();
    await saveSupplierPanelDraft(database, {
      supplierId,
      productId,
      values: { ...readyValues("BLOCKED"), imageUrls: [] },
    });
    const error = await expectAppError(
      submitSupplierPanelProduct(database, { supplierId, productId }),
      "VALIDATION",
    );
    expect(String(error)).toContain("Corrija 1 pendência");
    expect(String(error)).toContain("Adicione pelo menos 1 imagem");
  });

  it("refuses to publish a new product without NCM, origin and unit", async () => {
    const productId = randomUUID();
    await saveSupplierPanelDraft(database, {
      supplierId,
      productId,
      values: { ...readyValues("NO-NCM"), fiscal: EMPTY_PRODUCT_FISCAL },
    });

    const error = await expectAppError(
      submitSupplierPanelProduct(database, { supplierId, productId }),
      "VALIDATION",
    );

    expect(String(error)).toContain("Corrija 1 pendência");
  });

  it("refuses a product's own ICMS code that does not fit the supplier's regime", async () => {
    await setFiscalProfile(FISCAL_PROFILE);

    const saving = saveSupplierPanelDraft(database, {
      supplierId,
      productId: randomUUID(),
      values: {
        ...readyValues("ICMS-0"),
        fiscal: { ...EMPTY_PRODUCT_FISCAL, ncm: "61091000", origin: 0, unit: "UN", icmsCode: "00" },
      },
    });

    const error = await expectAppError(saving, "VALIDATION");
    await setFiscalProfile(null);
    expect(String(error)).toContain("CSOSN");
  });

  it("publishes a new product with only the NCM when Marca has origin and unit", async () => {
    await setFiscalProfile(FISCAL_PROFILE);
    const productId = randomUUID();
    await saveSupplierPanelDraft(database, {
      supplierId,
      productId,
      values: { ...readyValues("BRAND-0"), fiscal: { ...EMPTY_PRODUCT_FISCAL, ncm: "61091000" } },
    });

    const published = await submitSupplierPanelProduct(database, { supplierId, productId });
    const missing = await listSupplierPanelProducts(database, {
      ...LIST,
      supplierId,
      fiscal: "missing",
      pageSize: 100,
    });
    await setFiscalProfile(null);

    expect(published.reviewStatus).toBe("approved");
    expect(published.fiscal).toMatchObject({ origin: null, unit: null });
    expect(missing.items.some((item) => item.sku === "BRAND-0")).toBe(false);
  });

  it("takes a new product off sale when its NCM is erased after it was published", async () => {
    const productId = randomUUID();
    await saveSupplierPanelDraft(database, { supplierId, productId, values: readyValues("NEW-0") });
    await submitSupplierPanelProduct(database, { supplierId, productId });
    const stored = await getSupplierPanelProduct(database, { supplierId, productId });

    const saved = await saveSupplierPanelDraft(database, {
      supplierId,
      productId,
      values: { ...readyValues("NEW-0"), fiscal: EMPTY_PRODUCT_FISCAL },
      expectedUpdatedAt: stored.updatedAt.toISOString(),
    });

    expect(stored.reviewStatus).toBe("approved");
    expect(saved.reviewStatus).toBe("draft");
  });

  it("keeps a product from before the fiscal fields on sale when it is edited without NCM", async () => {
    const productId = randomUUID();
    await saveSupplierPanelDraft(database, { supplierId, productId, values: readyValues("OLD-0") });
    await submitSupplierPanelProduct(database, { supplierId, productId });
    await database
      .update(supplierProducts)
      .set({ fiscal: {}, fiscalRequired: false })
      .where(eq(supplierProducts.id, productId));
    const stored = await getSupplierPanelProduct(database, { supplierId, productId });

    const saved = await saveSupplierPanelDraft(database, {
      supplierId,
      productId,
      values: {
        ...readyValues("OLD-0"),
        title: "Camiseta básica algodão - Preta nova",
        fiscal: EMPTY_PRODUCT_FISCAL,
      },
      expectedUpdatedAt: stored.updatedAt.toISOString(),
    });

    expect(saved.reviewStatus).toBe("approved");
    expect(saved.completeness.fiscal).toEqual([
      expect.objectContaining({ field: "fiscal.ncm", severity: "fiscal" }),
    ]);
  });

  it("refuses to publish a new product without any weight", async () => {
    const productId = randomUUID();
    await saveSupplierPanelDraft(database, {
      supplierId,
      productId,
      values: { ...readyValues("NO-WEIGHT"), mercadoLivreAttributes: {} },
    });

    const error = await expectAppError(
      submitSupplierPanelProduct(database, { supplierId, productId }),
      "VALIDATION",
    );

    expect(String(error)).toContain("Corrija 1 pendência");
  });

  it("publishes a new product with only its own weight from the NF-e data", async () => {
    const productId = randomUUID();
    const values = readyValues("NET-WEIGHT");
    await saveSupplierPanelDraft(database, {
      supplierId,
      productId,
      values: {
        ...values,
        mercadoLivreAttributes: {},
        fiscal: {
          ...EMPTY_PRODUCT_FISCAL,
          ncm: "61091000",
          origin: 0,
          unit: "UN",
          netWeightGrams: 250,
        },
      },
    });

    const published = await submitSupplierPanelProduct(database, { supplierId, productId });

    expect(published.reviewStatus).toBe("approved");
  });

  it("takes a new product off sale when its weight is erased after it was published", async () => {
    const productId = randomUUID();
    await saveSupplierPanelDraft(database, { supplierId, productId, values: readyValues("W-0") });
    const published = await submitSupplierPanelProduct(database, { supplierId, productId });

    const saved = await saveSupplierPanelDraft(database, {
      supplierId,
      productId,
      values: { ...readyValues("W-0"), mercadoLivreAttributes: {} },
      expectedUpdatedAt: published.updatedAt.toISOString(),
    });

    expect(saved.reviewStatus).toBe("draft");
  });

  it("keeps a product from before the weight rule on sale when it is edited without weight", async () => {
    const productId = randomUUID();
    await saveSupplierPanelDraft(database, { supplierId, productId, values: readyValues("OLD-W") });
    await submitSupplierPanelProduct(database, { supplierId, productId });
    await database
      .update(supplierProducts)
      .set({ mercadoLivreAttributes: {}, weightRequired: false })
      .where(eq(supplierProducts.id, productId));
    const stored = await getSupplierPanelProduct(database, { supplierId, productId });

    const saved = await saveSupplierPanelDraft(database, {
      supplierId,
      productId,
      values: {
        ...readyValues("OLD-W"),
        title: "Camiseta básica algodão - Preta nova",
        mercadoLivreAttributes: {},
      },
      expectedUpdatedAt: stored.updatedAt.toISOString(),
    });

    expect(saved.reviewStatus).toBe("approved");
    expect(saved.completeness.improvements).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          rule: "package_recommended",
          message:
            "Informe o peso da embalagem: sem ele, o frete dos revendedores é estimado para até 0,5 kg",
        }),
      ]),
    );
  });

  it("puts a complete draft on sale as soon as it is published, with no team review", async () => {
    const productId = randomUUID();
    await saveSupplierPanelDraft(database, {
      supplierId,
      productId,
      values: readyValues("FLOW-0"),
    });

    const published = await submitSupplierPanelProduct(database, { supplierId, productId });

    expect(published.reviewStatus).toBe("approved");
    expect(published.submittedAt).not.toBeNull();
  });

  it("still lets the team approve a product left in the old review queue", async () => {
    const submitted = await legacyInReview("FLOW-1");
    expect(submitted.reviewStatus).toBe("in_review");
    const approved = await approveSupplierPanelProduct(database, {
      supplierId,
      productId: submitted.id,
      reviewerId: REVIEWER,
    });
    expect(approved).toMatchObject({
      reviewStatus: "approved",
      reviewedBy: REVIEWER,
      rejectionReasons: [],
    });
    await expectAppError(
      approveSupplierPanelProduct(database, {
        supplierId,
        productId: submitted.id,
        reviewerId: REVIEWER,
      }),
      "CONFLICT",
    );
  });

  it("keeps rejection reasons and turns the product back into a draft on edit", async () => {
    const submitted = await legacyInReview("FLOW-2");
    const reasons = [{ field: "imageUrls", rule: "image_quality", message: "Imagem desfocada" }];
    await expectAppError(
      rejectSupplierPanelProduct(database, {
        supplierId,
        productId: submitted.id,
        reviewerId: REVIEWER,
        reasons: [],
      }),
      "VALIDATION",
    );
    const rejected = await rejectSupplierPanelProduct(database, {
      supplierId,
      productId: submitted.id,
      reviewerId: REVIEWER,
      reasons,
    });
    expect(rejected).toMatchObject({ reviewStatus: "rejected", rejectionReasons: reasons });
    const edited = await saveSupplierPanelDraft(database, {
      supplierId,
      productId: submitted.id,
      expectedUpdatedAt: rejected.updatedAt.toISOString(),
      values: { ...readyValues("FLOW-2"), imageUrls: ["https://imagens.test/nitida.jpg"] },
    });
    expect(edited).toMatchObject({ reviewStatus: "draft", rejectionReasons: reasons });
  });

  it("keeps an approved product on sale on a title or stock change", async () => {
    const submitted = await legacyInReview("FLOW-3");
    const approved = await approveSupplierPanelProduct(database, {
      supplierId,
      productId: submitted.id,
      reviewerId: REVIEWER,
    });
    const restocked = await saveSupplierPanelDraft(database, {
      supplierId,
      productId: approved.id,
      expectedUpdatedAt: approved.updatedAt.toISOString(),
      values: { ...readyValues("FLOW-3"), stock: 30, costCents: 2600 },
    });
    expect(restocked.reviewStatus).toBe("approved");
    const retitled = await saveSupplierPanelDraft(database, {
      supplierId,
      productId: approved.id,
      expectedUpdatedAt: restocked.updatedAt.toISOString(),
      values: {
        ...readyValues("FLOW-3"),
        stock: 30,
        costCents: 2600,
        title: "Camiseta nova - Branca",
      },
    });
    expect(retitled.reviewStatus).toBe("approved");
  });
});

describe("listSupplierPanelProducts", () => {
  it("counts each status for the search and filters, sorts and pages the list", async () => {
    const all = await listSupplierPanelProducts(database, { ...LIST, supplierId });
    expect(all.counts.all).toBe(all.total);
    expect(all.counts.draft).toBeGreaterThan(0);
    const drafts = await listSupplierPanelProducts(database, {
      ...LIST,
      supplierId,
      status: "draft",
    });
    expect(drafts.items.every((item) => item.reviewStatus === "draft")).toBe(true);
    expect(drafts.total).toBe(all.counts.draft);
    const bySku = await listSupplierPanelProducts(database, {
      ...LIST,
      supplierId,
      sort: "sku",
      direction: "asc",
      pageSize: 10,
    });
    const skus = bySku.items.map((item) => item.sku);
    expect(skus).toEqual(skus.toSorted());
    const searched = await listSupplierPanelProducts(database, {
      ...LIST,
      supplierId,
      query: "flow-1",
    });
    expect(searched.items.map((item) => item.sku)).toEqual(["FLOW-1"]);
    expect(searched.counts).toMatchObject({ all: 1, approved: 1, draft: 0 });
    expect(searched.items[0]?.categoryName).toBe("Painel teste");
  });

  it("counts the drafts like the Rascunhos tab, and none for a supplier without products", async () => {
    const drafts = await listSupplierPanelProducts(database, {
      ...LIST,
      supplierId,
      status: "draft",
    });

    const count = await countSupplierPanelDrafts(database, supplierId);
    const none = await countSupplierPanelDrafts(database, randomUUID());

    expect(count).toBe(drafts.total);
    expect(count).toBeGreaterThan(0);
    expect(none).toBe(0);
  });

  it("counts and lists only the products still missing NF-e data", async () => {
    const productId = randomUUID();
    await saveSupplierPanelDraft(database, {
      supplierId,
      productId,
      values: { ...readyValues("FISCAL-MISSING"), fiscal: EMPTY_PRODUCT_FISCAL },
    });

    const missing = await listSupplierPanelProducts(database, {
      ...LIST,
      supplierId,
      fiscal: "missing",
      pageSize: 100,
    });

    expect(missing.items.map((item) => item.sku)).toContain("FISCAL-MISSING");
    expect(missing.items.some((item) => item.sku === "FLOW-1")).toBe(false);
    expect(missing.missingFiscalCount).toBe(missing.total);
  });

  it("never lists another supplier's products and fails for an unknown supplier", async () => {
    const list = await listSupplierPanelProducts(database, {
      ...LIST,
      supplierId: otherSupplierId,
    });
    expect(list.items.map((item) => item.sku)).toEqual(["FOREIGN"]);
    await expectAppError(
      listSupplierPanelProducts(database, { ...LIST, supplierId: randomUUID() }),
      "NOT_FOUND",
    );
    await expectAppError(
      getSupplierPanelProduct(database, { supplierId, productId: randomUUID() }),
      "NOT_FOUND",
    );
  });
});

async function exportedBatches(filter: Parameters<typeof supplierCatalogExportBatches>[1]) {
  const batches: ProductExportSource[][] = [];
  for await (const batch of supplierCatalogExportBatches(database, filter, 2)) {
    batches.push(batch);
  }
  return batches;
}

describe("supplierCatalogExportBatches", () => {
  const EXPORT_FILTER = { status: "all", query: "EXPORTAR", fiscal: "all" } as const;

  it("reads the list's products in SKU order, a batch at a time", async () => {
    for (const sku of ["EXPORTAR-C", "EXPORTAR-A", "EXPORTAR-B"]) {
      await saveSupplierPanelDraft(database, {
        supplierId,
        productId: randomUUID(),
        values: readyValues(sku),
      });
    }

    const batches = await exportedBatches({ ...EXPORT_FILTER, supplierId });

    expect(batches.map((batch) => batch.map((product) => product.sku))).toEqual([
      ["EXPORTAR-A", "EXPORTAR-B"],
      ["EXPORTAR-C"],
    ]);
    expect(batches[0]?.[0]).toMatchObject({
      costCents: 2500,
      suggestedPriceCents: 4990,
      stock: 8,
      imageUrls: ["https://imagens.test/1.jpg"],
      fiscal: { ncm: "61091000", origin: 0, unit: "UN" },
    });
  });

  it("keeps the list's status filter", async () => {
    const batches = await exportedBatches({ ...EXPORT_FILTER, status: "approved", supplierId });

    expect(batches).toEqual([]);
  });

  it("never reads another supplier's products and fails for an unknown supplier", async () => {
    const all = await exportedBatches({ ...EXPORT_FILTER, query: undefined, supplierId });
    const unknown = exportedBatches({ ...EXPORT_FILTER, supplierId: randomUUID() });

    expect(all.flat().some((product) => product.sku === "FOREIGN")).toBe(false);
    await expectAppError(unknown, "NOT_FOUND");
  });
});
