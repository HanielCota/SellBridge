import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import {
  orderItems,
  orders,
  orderShipments,
  organization,
  storeConnections,
} from "@sellbridge/database/schema";
import { and, eq } from "drizzle-orm";
import { forwardableProduct } from "./catalog-fixtures";
import { e2eDatabase } from "./database";
import {
  ADMIN_USER,
  chooseConnectedStoreSupplier,
  completeOnboarding,
  DEMO_USER,
  enableAdminMode,
  gotoHydrated,
  signIn,
  signUp,
  waitForHydration,
} from "./helpers";
import { expectSoldOutTagReadable } from "./sold-out-tag";
import { supplierAccounts } from "./supplier-accounts";

/*
 * Regressions from the screen sweep of 03/11/2026: pages that scrolled sideways on a phone,
 * words broken in two, cut texts and controls that read as broken.
 */

const PHONE = { width: 375, height: 812 };
/** Other specs add listings to the demo account meanwhile and push older ones off a page of 12. */
const ALL_LISTINGS = "/publicacoes?pageSize=48";
const database = e2eDatabase();
const accounts = supplierAccounts(database);

test.afterAll(async () => {
  await accounts.removeAll();
  await database.$client.end();
});

/** The month before today's, in Brazil, as the report's `mes` param ("2026-10"). */
function previousMonth(): string {
  const [year = "", month = ""] = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
  })
    .format(new Date())
    .split("-");
  const date = new Date(Date.UTC(Number(year), Number(month) - 2, 1));
  return date.toISOString().slice(0, 7);
}

async function sidewaysScroll(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

/** The elements that reach past the page's right edge, so a failure names what pushed it. */
async function elementsPastTheEdge(page: Page): Promise<string> {
  const elements = await page.evaluate(() => {
    const edge = document.documentElement.clientWidth;
    return [...document.querySelectorAll<HTMLElement>("body *")]
      .filter((element) => element.getBoundingClientRect().right > edge)
      .map((element) => {
        const right = element.getBoundingClientRect().right.toFixed(2);
        return `${element.tagName.toLowerCase()}.${element.className} (right ${right}px)`;
      });
  });
  return `Past the page's edge: ${elements.join("; ")}`;
}

/** How many pixels a placeholder runs past its input's text box. */
async function placeholderOverflow(page: Page, placeholder: string): Promise<number> {
  return page.getByPlaceholder(placeholder).evaluate((input: HTMLInputElement) => {
    const style = getComputedStyle(input);
    const placeholderStyle = getComputedStyle(input, "::placeholder");
    const context = document.createElement("canvas").getContext("2d");
    if (context === null) {
      throw new Error("No 2D canvas to measure the placeholder");
    }

    context.font = `${placeholderStyle.fontWeight} ${placeholderStyle.fontSize} ${placeholderStyle.fontFamily}`;
    // Native search controls can report clientWidth without their padding in Chromium.
    const room =
      input.getBoundingClientRect().width -
      Number.parseFloat(style.borderLeftWidth) -
      Number.parseFloat(style.borderRightWidth) -
      Number.parseFloat(style.paddingLeft) -
      Number.parseFloat(style.paddingRight);
    return context.measureText(input.placeholder).width - room;
  });
}

test("the monthly report table scrolls inside its card, not the whole phone page", async ({
  page,
}) => {
  await signIn(page, DEMO_USER);
  await page.setViewportSize(PHONE);
  // The month before: the current one may still have no orders (e.g. on day 1).
  await gotoHydrated(page, `/financeiro/relatorio?mes=${previousMonth()}`);
  await expect(page.getByRole("heading", { name: "Indicadores" })).toBeVisible();

  expect(await sidewaysScroll(page), await elementsPastTheEdge(page)).toBe(0);
});

test("on a phone the first store's page fits once its supplier is chosen", async ({ page }) => {
  await signUp(page, "Revendedora Primeira Loja");
  await completeOnboarding(page);
  await page.setViewportSize(PHONE);

  await gotoHydrated(page, "/lojas");

  await expect(page.getByRole("heading", { name: "Conecte sua primeira loja" })).toBeVisible();
  await page.getByRole("link", { name: "Conectar Mercado Livre", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Autorizar o SellBridge" })).toBeVisible();
  await waitForHydration(page);
  await page.getByLabel("Nome da loja").fill("Loja Mobile");
  await page.getByRole("button", { name: "Autorizar acesso" }).click();
  await chooseConnectedStoreSupplier(page);
  const store = page.getByRole("listitem").filter({
    has: page.getByRole("heading", { name: "Loja Mobile", exact: true }),
  });
  await expect(store.getByText("BH Beauty Distribuidora", { exact: true })).toBeVisible();
  expect(await sidewaysScroll(page), await elementsPastTheEdge(page)).toBe(0);
});

test("on a phone the store figures keep their labels whole", async ({ page }) => {
  await signIn(page, DEMO_USER);
  await page.setViewportSize(PHONE);
  await gotoHydrated(page, "/lojas");
  const label = page.locator("main dt", { hasText: /^Publicações$/ }).first();
  await expect(label).toBeVisible();

  // Compare with the label's line height so the check survives typography changes.
  const lines = await label.evaluate((element) => {
    const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight);
    return Math.round(element.getBoundingClientRect().height / lineHeight);
  });
  expect(lines).toBe(1);
});

test("on a phone the sold-out tag stays clear of the state pill", async ({ page }) => {
  await signIn(page, DEMO_USER);
  await page.setViewportSize(PHONE);
  await gotoHydrated(page, ALL_LISTINGS);
  const card = page
    .locator("main article")
    .filter({ hasText: "Sem estoque no fornecedor" })
    .first();
  await expect(card).toBeVisible();

  await expectSoldOutTagReadable(card);
});

test("a narrow desktop card keeps the sold-out tag clear of the state pill", async ({ page }) => {
  await signIn(page, DEMO_USER);
  await page.setViewportSize({ width: 1280, height: 900 });
  await gotoHydrated(page, ALL_LISTINGS);
  const card = page
    .locator("main article")
    .filter({ hasText: "Sem estoque no fornecedor" })
    .first();
  await expect(card).toBeVisible();

  // Four columns beside the menu make cards this narrow on a desktop.
  await card.evaluate((element) => {
    element.style.setProperty("width", "250px");
  });

  await expectSoldOutTagReadable(card);
});

test("a connected store's supplier name never breaks with a hyphen", async ({ page }) => {
  await signIn(page, DEMO_USER);
  await page.setViewportSize(PHONE);
  await gotoHydrated(page, "/lojas");
  const name = page.getByText("BH Beauty Distribuidora", { exact: true }).first();
  await expect(name).toBeVisible();

  // "forne-cedor": the browser hyphenated it in the narrow column.
  expect(await name.evaluate((element) => getComputedStyle(element).hyphens)).not.toBe("auto");
});

test("a supplier's product card keeps each price on one line on a small phone", async ({
  page,
}) => {
  await signIn(page, DEMO_USER);
  await gotoHydrated(page, "/fornecedores");
  await page.locator("main a[href^='/fornecedores/']").first().click();
  // The smallest phones in use: the narrowest cards, where "R$ 119,90" broke in two.
  await page.setViewportSize({ width: 320, height: 640 });
  const prices = page.locator("main dd").filter({ hasText: /^R\$/ });
  await expect(prices.first()).toBeVisible();

  const tallest = await prices.evaluateAll((elements) =>
    Math.max(...elements.map((element) => element.getBoundingClientRect().height)),
  );
  expect(tallest).toBeLessThan(28);
});

test("the suppliers list says 1 produto, never 1 produtos", async ({ page }) => {
  await signIn(page, DEMO_USER);
  await gotoHydrated(page, "/fornecedores");
  await expect(page.getByText(/^\d+ produtos?$/).first()).toBeVisible();

  await expect(page.getByText("1 produtos", { exact: true })).toHaveCount(0);
});

test("the supplier search hint fits a phone", async ({ page }) => {
  await signIn(page, DEMO_USER);
  await page.setViewportSize(PHONE);
  await gotoHydrated(page, "/fornecedores");

  expect(await placeholderOverflow(page, "Buscar nicho ou produto")).toBeLessThanOrEqual(0);
});

test("the ticket search hint fits a phone", async ({ page }) => {
  await signIn(page, ADMIN_USER);
  await page.setViewportSize({ width: 1366, height: 900 });
  await enableAdminMode(page);
  await page.setViewportSize(PHONE);
  await gotoHydrated(page, "/admin/chamados");
  expect(await placeholderOverflow(page, "Assunto, revendedor ou e-mail")).toBeLessThanOrEqual(0);
});

async function createStaffShipment() {
  const [store] = await database
    .select({ id: storeConnections.id, tenantId: storeConnections.tenantId })
    .from(storeConnections)
    .innerJoin(organization, eq(organization.id, storeConnections.tenantId))
    .where(and(eq(organization.slug, "ana-revendedora-demo"), eq(storeConnections.manual, false)))
    .limit(1);
  const product = await forwardableProduct(database);

  if (store === undefined || product === undefined) {
    throw new Error("The demo store or a supplier product is missing.");
  }

  const tenantId = store.tenantId;
  const externalOrderId = `E2E-STAFF-SHIPMENT-${randomUUID().slice(0, 8)}`;
  return database.transaction(async (transaction) => {
    const [order] = await transaction
      .insert(orders)
      .values({
        tenantId,
        storeConnectionId: store.id,
        externalOrderId,
        status: "paid",
        totalCents: product.suggestedPriceCents,
        orderedAt: new Date(),
      })
      .returning({ id: orders.id });

    if (order === undefined) {
      throw new Error("The staff shipment order was not created.");
    }

    const [item] = await transaction
      .insert(orderItems)
      .values({
        tenantId,
        orderId: order.id,
        supplierProductId: product.id,
        title: product.title,
        quantity: 1,
        unitPriceCents: product.suggestedPriceCents,
        unitCostCents: product.costCents,
      })
      .returning({ id: orderItems.id });

    if (item === undefined) {
      throw new Error("The staff shipment item was not created.");
    }

    await transaction.insert(orderShipments).values({
      tenantId,
      orderId: order.id,
      supplierId: product.supplierId,
      address: {
        recipient: "Juliana Costa",
        street: "Rua das Flores",
        number: "10",
        complement: "",
        neighborhood: "Centro",
        city: "São Paulo",
        state: "SP",
        postalCode: "01001-000",
      },
      items: [{ orderItemId: item.id, title: product.title, sku: product.sku, quantity: 1 }],
    });
    return { orderId: order.id, url: `/admin/envios?query=${externalOrderId}` };
  });
}

test.describe("mobile staff shipment layouts", () => {
  let shipment: Awaited<ReturnType<typeof createStaffShipment>> | undefined;

  test.beforeAll(async () => {
    shipment = await createStaffShipment();
  });

  test.beforeEach(async ({ page }) => {
    if (shipment === undefined) {
      throw new Error("The staff shipment fixture is missing.");
    }

    await signIn(page, ADMIN_USER);
    await enableAdminMode(page);
    await page.setViewportSize(PHONE);
    await gotoHydrated(page, shipment.url);
  });

  test.afterAll(async () => {
    if (shipment !== undefined) {
      await database.delete(orders).where(eq(orders.id, shipment.orderId));
    }
  });

  test("on a phone the shipments list turns into cards that fit", async ({ page }) => {
    const cards = page.getByRole("list", { name: "Envios" });

    await expect(cards).toBeVisible();
    await expect(page.getByRole("table")).toBeHidden();
    expect(await sidewaysScroll(page), await elementsPastTheEdge(page)).toBe(0);
  });

  test("long reseller and supplier names never widen the phone shipments page", async ({
    page,
  }) => {
    const names = page.getByRole("list", { name: "Envios" }).locator("li p").first();
    await expect(names).toBeVisible();

    // The line never wraps (it ends in "…"); on CI such names made the column 17px wider.
    await names.evaluate((element) => {
      element.replaceChildren(
        "Revendedora Devolução Comprida · Calçados Franca Devolução Comprida",
      );
    });

    expect(await sidewaysScroll(page), await elementsPastTheEdge(page)).toBe(0);
  });
});

test("the support performance page uses the usual title and fits its narrow bars", async ({
  page,
}) => {
  await signIn(page, ADMIN_USER);
  await enableAdminMode(page);
  // At this width the target chart sits in a narrow band of the overview (about 440px).
  await page.setViewportSize({ width: 960, height: 900 });
  // A fixed 30-day period: the default month has a single bar on its first day.
  await gotoHydrated(page, "/admin/chamados/metricas?period=30d");
  const title = page.getByRole("heading", { name: "Desempenho do suporte", level: 1 });
  await expect(title).toBeVisible();

  await expect(title).toHaveClass(/\badmin-title\b/);
  // In that box ten bars read "25/1" and their "100%" touched.
  const bars = page.getByRole("figure", { name: /por período, com a meta$/ });
  const fit = await bars.evaluate((figure) => {
    const shown = [...figure.querySelectorAll<HTMLElement>("span.tabular-nums")].filter(
      (span) => span.offsetParent !== null,
    );
    return {
      width: figure.getBoundingClientRect().width,
      cut: shown.filter((span) => span.scrollWidth > span.clientWidth).length,
      dates: shown.filter((span) => span.title === "").length,
    };
  });
  expect(fit.width).toBeLessThan(576);
  expect(fit.cut).toBe(0);
  expect(fit.dates).toBe(5);
});

test("the 404 page's way back stands out in dark mode", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("sellbridge-theme", "dark"));
  await gotoHydrated(page, "/nao-existe");
  const button = page.getByRole("link", { name: "Voltar ao início" });
  await expect(button).toBeVisible();

  // Contrast between the button and the page: the outline button sat at about 1.1:1.
  const contrast = await button.evaluate((element) => {
    const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (context === null) {
      throw new Error("No 2D canvas to read the colors");
    }
    const luminance = (color: string) => {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [red = 0, green = 0, blue = 0] = context.getImageData(0, 0, 1, 1).data;
      const linear = [red, green, blue].map((channel) => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
    };
    const buttonLight = luminance(getComputedStyle(element).backgroundColor);
    const pageLight = luminance(getComputedStyle(document.body).backgroundColor);
    return (Math.max(buttonLight, pageLight) + 0.05) / (Math.min(buttonLight, pageLight) + 0.05);
  });
  expect(contrast).toBeGreaterThan(3);
});
