import type { AdminSupplierValues } from "@sellbridge/shared/schemas";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { supplierErpConnections, suppliers } from "../schema/index.ts";
import {
  createTestDatabase,
  createTestSupplierProduct,
  createTestTenants,
} from "../testing/fixtures.ts";
import { TEST_SUPPLIER_FISCAL } from "../testing/shipment-invoice-fixtures.ts";
import { saveAdminSupplier } from "./admin-suppliers.ts";
import { upsertErpConnection } from "./erp-connections.ts";
import { setErpInvoicing } from "./shipment-invoices.ts";
import { createSupplierBrand, updateSupplierBrand } from "./supplier-brand.ts";
import {
  isDirectInvoiceUnconfirmed,
  isOnBehalfInvoiceOff,
  keepDirectInvoice,
} from "./supplier-invoice-setup.ts";

const database = createTestDatabase();
const cleanups: (() => Promise<void>)[] = [];
let supplierId = "";

beforeEach(async () => {
  const supplier = await createTestSupplierProduct(database, {
    sku: `NOTA-${crypto.randomUUID()}`,
    title: "Luminária",
    costCents: 1000,
    suggestedPriceCents: 2500,
  });
  cleanups.push(supplier.cleanup);
  supplierId = supplier.supplierId;
});

afterAll(async () => {
  for (const cleanup of cleanups) await cleanup();
  await database.$client.end();
});

async function chooseInvoiceModel(model: "direct" | "on_behalf") {
  await database.execute(
    sql`update suppliers set fiscal_profile = jsonb_build_object('invoiceModel', ${model}::text) where id = ${supplierId}`,
  );
}

async function connectBling(invoiceEnabled: boolean) {
  await database.insert(supplierErpConnections).values({
    supplierId,
    provider: "bling",
    accessTokenEnc: "enc-access",
    refreshTokenEnc: "enc-refresh",
    expiresAt: new Date(Date.now() + 3_600_000),
    invoiceEnabledAt: invoiceEnabled ? new Date() : null,
  });
}

describe("isOnBehalfInvoiceOff", () => {
  it("warns when venda à ordem is chosen and the Bling note is off", async () => {
    await chooseInvoiceModel("on_behalf");
    await connectBling(false);

    expect(await isOnBehalfInvoiceOff(database, supplierId)).toBe(true);
  });

  it("warns when venda à ordem is chosen and no Bling is connected", async () => {
    await chooseInvoiceModel("on_behalf");

    expect(await isOnBehalfInvoiceOff(database, supplierId)).toBe(true);
  });

  it("stays quiet once the Bling issues the notes", async () => {
    await chooseInvoiceModel("on_behalf");
    await connectBling(true);

    expect(await isOnBehalfInvoiceOff(database, supplierId)).toBe(false);
  });

  it("warns again when the connected Bling that issued the notes was disconnected", async () => {
    await chooseInvoiceModel("on_behalf");
    await connectBling(true);
    await database
      .update(supplierErpConnections)
      .set({ status: "disconnected" })
      .where(eq(supplierErpConnections.supplierId, supplierId));

    expect(await isOnBehalfInvoiceOff(database, supplierId)).toBe(true);
  });

  it("says nothing about a supplier that sends the note directly", async () => {
    await chooseInvoiceModel("direct");

    expect(await isOnBehalfInvoiceOff(database, supplierId)).toBe(false);
  });
});

describe("isDirectInvoiceUnconfirmed", () => {
  it("asks a supplier whose profile predates the choice, which reads as the direct note", async () => {
    await database.execute(
      sql`update suppliers set fiscal_profile = '{"cnpj":"11222333000181"}'::jsonb where id = ${supplierId}`,
    );

    expect(await isDirectInvoiceUnconfirmed(database, supplierId)).toBe(true);
  });

  it("stops asking once the supplier keeps the direct note", async () => {
    await chooseInvoiceModel("direct");

    expect(await keepDirectInvoice(database, supplierId)).toBe(true);
    expect(await isDirectInvoiceUnconfirmed(database, supplierId)).toBe(false);
  });

  it("does not ask a supplier on venda à ordem, which has nothing to keep", async () => {
    await chooseInvoiceModel("on_behalf");

    expect(await isDirectInvoiceUnconfirmed(database, supplierId)).toBe(false);
    expect(await keepDirectInvoice(database, supplierId)).toBe(false);
  });

  it("does not ask a supplier that has not filled its fiscal data", async () => {
    expect(await isDirectInvoiceUnconfirmed(database, supplierId)).toBe(false);
  });
});

describe("venda à ordem notes follow the model", () => {
  it("refuses to turn the notes off for a supplier on venda à ordem", async () => {
    await chooseInvoiceModel("on_behalf");
    await connectBling(true);

    await expect(setErpInvoicing(database, { supplierId, enabled: false })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(await isOnBehalfInvoiceOff(database, supplierId)).toBe(false);
  });

  it("still turns the notes off for a supplier on the direct note", async () => {
    await chooseInvoiceModel("direct");
    await connectBling(true);

    expect(await setErpInvoicing(database, { supplierId, enabled: false })).toBe(true);
  });

  it("turns the notes on when a supplier on venda à ordem connects its Bling", async () => {
    await chooseInvoiceModel("on_behalf");

    const connection = await upsertErpConnection(database, {
      supplierId,
      provider: "bling",
      userId: null,
      tokens: {
        accessTokenEnc: "enc-access",
        refreshTokenEnc: "enc-refresh",
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });

    expect(connection.invoiceEnabledAt).not.toBeNull();
    expect(await isOnBehalfInvoiceOff(database, supplierId)).toBe(false);
  });

  it("leaves the notes off when a supplier on the direct note connects its Bling", async () => {
    await chooseInvoiceModel("direct");

    const connection = await upsertErpConnection(database, {
      supplierId,
      provider: "bling",
      userId: null,
      tokens: {
        accessTokenEnc: "enc-access",
        refreshTokenEnc: "enc-refresh",
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });

    expect(connection.invoiceEnabledAt).toBeNull();
  });
});

describe("saving venda à ordem", () => {
  const BRAND: AdminSupplierValues = {
    name: "Ateliê da Nota",
    niche: "Casa e decoração",
    description: "",
    state: "MG",
    city: "Divinópolis",
    logoUrl: null,
    contactEmail: "pedidos@example.com",
    acceptWithinHours: 24,
    dispatchWithinHours: 48,
  };

  async function brandWithBlingOff() {
    const tenants = await createTestTenants(database, 1);
    const organizationId = tenants.ids[0] ?? "";
    const created = await createSupplierBrand(database, {
      organizationId,
      values: { ...BRAND, fiscalProfile: TEST_SUPPLIER_FISCAL },
    });
    cleanups.push(async () => {
      await database.delete(suppliers).where(eq(suppliers.id, created.id));
      await tenants.cleanup();
    });
    supplierId = created.id;
    await connectBling(false);
    return organizationId;
  }

  it("turns the notes on in the connected Bling when the supplier saves venda à ordem", async () => {
    const organizationId = await brandWithBlingOff();

    await updateSupplierBrand(database, {
      organizationId,
      values: { ...BRAND, fiscalProfile: { ...TEST_SUPPLIER_FISCAL, invoiceModel: "on_behalf" } },
    });

    expect(await isOnBehalfInvoiceOff(database, supplierId)).toBe(false);
  });

  it("turns the notes on when the team saves venda à ordem for the supplier", async () => {
    await brandWithBlingOff();

    await saveAdminSupplier(database, {
      ...BRAND,
      supplierId,
      fiscalProfile: { ...TEST_SUPPLIER_FISCAL, invoiceModel: "on_behalf" },
    });

    expect(await isOnBehalfInvoiceOff(database, supplierId)).toBe(false);
  });

  it("keeps the Bling notes as they were when the supplier saves the direct note", async () => {
    const organizationId = await brandWithBlingOff();

    await updateSupplierBrand(database, {
      organizationId,
      values: { ...BRAND, fiscalProfile: TEST_SUPPLIER_FISCAL },
    });
    const [connection] = await database
      .select({ invoiceEnabledAt: supplierErpConnections.invoiceEnabledAt })
      .from(supplierErpConnections)
      .where(eq(supplierErpConnections.supplierId, supplierId));

    expect(connection?.invoiceEnabledAt).toBeNull();
  });
});
