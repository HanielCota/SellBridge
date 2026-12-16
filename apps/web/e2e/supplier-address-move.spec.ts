import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import {
  organization,
  storeConnections,
  storePickupAddressChecks,
  storeSuppliers,
  suppliers,
} from "@sellbridge/database/schema";
import { suggestedTaxDefaults } from "@sellbridge/shared/supplier-fiscal";
import { eq } from "drizzle-orm";
import { e2eDatabase } from "./database";
import { gotoHydrated } from "./helpers";
import { tokenCipher } from "./marketplaces.server";
import { E2E_SHOPEE_MOVING_SHOP_ID, E2E_SHOPEE_SUPPLIER_ADDRESS } from "./shopee.fixture";
import { giveTestBrand, supplierAccounts } from "./supplier-accounts";

const database = e2eDatabase();
const accounts = supplierAccounts(database);
const RUN = randomUUID().slice(0, 6);
const tenantIds: string[] = [];

/** A shop the stand-in knows only with the reseller's own address. */
const SHOP_WITHOUT_SUPPLIER_ADDRESS = "880077099";

test.afterAll(async () => {
  for (const tenantId of tenantIds) {
    await database.delete(storeConnections).where(eq(storeConnections.tenantId, tenantId));
    await database.delete(organization).where(eq(organization.id, tenantId));
  }
  await accounts.removeAll();
  await database.$client.end();
});

/** A supplier at its old address (another number on the same street) with one reseller store. */
async function movingSupplierWithStore(page: Page, shopId: string) {
  const email = await accounts.signUp(page, `Ateliê mudança ${RUN}`);
  const supplierId = await giveTestBrand(database, email, `Ateliê mudança ${RUN}`);
  await database
    .update(suppliers)
    .set({
      fiscalProfile: {
        cnpj: "11.222.333/0001-81",
        legalName: "Ateliê Divinópolis Confecções Ltda",
        stateRegistration: "062.307.904/0081",
        regime: "simples",
        address: { ...E2E_SHOPEE_SUPPLIER_ADDRESS, number: "999" },
        defaults: suggestedTaxDefaults("simples"),
      },
    })
    .where(eq(suppliers.id, supplierId));
  const tenantId = randomUUID();
  await database.insert(organization).values({
    id: tenantId,
    name: `Revenda mudança ${RUN}`,
    slug: `revenda-mudanca-${RUN}-${shopId}`,
    createdAt: new Date(),
  });
  tenantIds.push(tenantId);
  const [store] = await database
    .insert(storeConnections)
    .values({
      tenantId,
      marketplace: "shopee",
      externalShopId: shopId,
      shopName: `Loja mudança ${RUN}`,
      accessTokenEnc: tokenCipher.encrypt("e2e-shopee-token"),
    })
    .returning({ id: storeConnections.id });
  if (store === undefined) throw new Error("Store missing");
  await database.insert(storeSuppliers).values({ storeConnectionId: store.id, supplierId });
  return store.id;
}

/** The supplier types the new street number in Marca and saves. */
async function moveToNumber(page: Page, number: string) {
  await gotoHydrated(page, "/fornecedor/painel/marca?secao=nota-fiscal");
  await page.getByLabel("Número", { exact: true }).fill(number);
  await page.getByRole("button", { name: "Salvar", exact: true }).click();
  // The save bar leaves once nothing is left to save.
  await expect(page.getByRole("button", { name: /^Salva/ })).toBeHidden();
}

async function pickupVerdict(storeId: string) {
  await expect
    .poll(async () => {
      const [check] = await database
        .select({ result: storePickupAddressChecks.result })
        .from(storePickupAddressChecks)
        .where(eq(storePickupAddressChecks.storeConnectionId, storeId));
      return check?.result ?? null;
    })
    .not.toBeNull();
  const [check] = await database
    .select({
      result: storePickupAddressChecks.result,
      appliedAt: storePickupAddressChecks.appliedAt,
    })
    .from(storePickupAddressChecks)
    .where(eq(storePickupAddressChecks.storeConnectionId, storeId));
  return check;
}

test("quando o fornecedor muda de endereço, a loja que já tem o endereço novo passa a usá-lo na coleta", async ({
  page,
}) => {
  const storeId = await movingSupplierWithStore(page, E2E_SHOPEE_MOVING_SHOP_ID);

  await moveToNumber(page, E2E_SHOPEE_SUPPLIER_ADDRESS.number);

  const verdict = await pickupVerdict(storeId);
  expect(verdict?.result).toBe("ready");
  expect(verdict?.appliedAt).not.toBeNull();
});

test("quando a loja não tem o endereço novo do fornecedor, ela fica com o aviso de cadastrar", async ({
  page,
}) => {
  const storeId = await movingSupplierWithStore(page, SHOP_WITHOUT_SUPPLIER_ADDRESS);

  await moveToNumber(page, E2E_SHOPEE_SUPPLIER_ADDRESS.number);

  const verdict = await pickupVerdict(storeId);
  expect(verdict?.result).toBe("missing");
});
