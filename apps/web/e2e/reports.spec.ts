import { expect, test } from "@playwright/test";
import { simulateSale } from "./sales";
import {
  DEMO_USER,
  gotoHydrated,
  setListFilters,
  setListSort,
  setOverviewPeriod,
  signIn,
  signUp,
} from "./helpers";

test.describe("dashboard", () => {
  test("o calendário escolhe um período pelo mouse e pelo teclado", async ({ page }) => {
    await signIn(page, DEMO_USER);
    await gotoHydrated(page, "/dashboard");
    await setOverviewPeriod(page, "Escolher datas");
    const picker = page.getByRole("dialog", { name: "Escolher período" });
    const title = picker.getByRole("heading", { level: 2 });
    const currentMonth = (await title.textContent()) ?? "";
    await picker.getByRole("button", { name: "Mês anterior" }).click();
    await expect(title).not.toHaveText(currentMonth);

    await picker.getByRole("grid").locator('button[data-day$="-01"]').click();
    await expect(picker.getByText("Escolha o último dia")).toBeVisible();
    // Arrow keys move the focus along the grid: one day right, then a week down (the 9th).
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowDown");
    await expect(picker.locator('button[data-day$="-09"]')).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(picker.getByText("9 dias")).toBeVisible();
    await picker.getByRole("button", { name: "Aplicar" }).click();
    await expect(page).toHaveURL(/period=custom/);
  });

  test("mostra o faturamento, o gráfico, o que precisa de ação e os filtros", async ({ page }) => {
    await signIn(page, DEMO_USER);
    await gotoHydrated(page, "/dashboard");
    await expect(page.getByRole("heading", { level: 1, name: /Visão geral/ })).toBeVisible();
    // One sentence reads the period before any chart.
    await expect(page.getByText(/Nos últimos 30 dias (você vendeu|, nenhuma venda)/)).toBeVisible();
    const revenue = page.getByRole("region", { name: "Faturamento" });
    await expect(revenue.getByRole("figure", { name: "Gráfico: faturamento" })).toBeVisible();
    for (const label of ["Lucro", "Pedidos", "Ticket médio", "Margem"]) {
      await expect(revenue.getByText(label, { exact: true })).toBeVisible();
    }
    await expect(page.getByRole("heading", { name: "Para hoje" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Mais vendidos" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Por loja" })).toBeVisible();

    await setOverviewPeriod(page, "6 meses");
    await expect(page).toHaveURL(/period=180d/);
    await expect(revenue.getByRole("figure", { name: "Gráfico: faturamento" })).toBeVisible();

    await page.getByRole("combobox", { name: "Loja" }).click();
    await page.getByRole("option", { name: "Ana Moda" }).click();
    await expect(page).toHaveURL(/store=/);
    await expect(page.getByText("Ana Casa & Beleza")).toHaveCount(0);
  });

  test("a faixa de configuração não acompanha as outras páginas", async ({ page }) => {
    await signUp(page, "Revendedora Sem Faixa");
    await gotoHydrated(page, "/pedidos");
    await expect(page.getByRole("heading", { name: "Prepare sua loja" })).toHaveCount(0);
    await expect(page.getByText(/Próximo passo|Passo atual/)).toHaveCount(0);
  });

  // Regression: one day drew a single daily bucket, two lone dots instead of a line.
  test("Hoje mostra o dia hora a hora, comparado com o dia anterior", async ({ page }) => {
    await signIn(page, DEMO_USER);
    await simulateSale(page);
    await gotoHydrated(page, "/dashboard");
    await setOverviewPeriod(page, "Hoje");
    await expect(page).toHaveURL(/period=today/);
    await expect(page.getByText("no dia anterior", { exact: false }).first()).toBeVisible();
    const chart = page.getByRole("figure", { name: "Gráfico: faturamento" });
    await expect(async () => {
      await page.reload();
      await expect(chart.getByText("0h", { exact: true })).toBeVisible({ timeout: 10_000 });
    }).toPass({ timeout: 45_000 });
    // A line joins the hours: an area path with more than its starting point.
    await expect(chart.locator(".recharts-area-curve").first()).toHaveAttribute("d", /L|C/);
  });

  // Regression: with many hours on a narrow axis the labels were thinned from the start, so late
  // in the day "0h" disappeared. The phone width makes it happen at any hour: the hourly axis
  // keeps where the day starts.
  test("Hoje mostra onde o dia começa mesmo no celular", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await signIn(page, DEMO_USER);
    await simulateSale(page);
    await gotoHydrated(page, "/dashboard?period=today");
    const chart = page.getByRole("figure", { name: "Gráfico: faturamento" });
    await expect(async () => {
      await page.reload();
      await expect(chart.locator(".recharts-area-curve").first()).toBeVisible({ timeout: 10_000 });
    }).toPass({ timeout: 45_000 });

    await expect(chart.getByText("0h", { exact: true })).toBeVisible();
  });

  test("conta nova vê os primeiros passos no lugar dos números", async ({ page }) => {
    await signUp(page, "Revendedor Novo Dashboard");
    await gotoHydrated(page, "/dashboard");
    const setup = page.getByRole("region", { name: "Prepare sua loja" });
    await expect(setup).toBeVisible();
    await expect(setup.getByRole("link", { name: "Completar cadastro" })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Sua primeira venda aparece aqui" }),
    ).toBeVisible();
    // No zeros before the first sale: the revenue card and its filters wait for it.
    await expect(page.getByRole("region", { name: "Faturamento" })).toHaveCount(0);
  });
});

test.describe("financeiro", () => {
  test("a hovered statement row lights up to the card's bottom edge", async ({ page }) => {
    await signIn(page, DEMO_USER);
    await gotoHydrated(page, "/financeiro/extrato?period=30d");
    await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; }" });
    const list = page.getByRole("region", { name: "Financeiro por pedido" }).locator("ul").last();
    const row = list.locator(":scope > li").last().getByRole("button").first();
    await row.scrollIntoViewIfNeeded();

    await row.hover();
    const backgrounds = await list.evaluate(
      (element, rowElement) => {
        const box = element.getBoundingClientRect();
        // The first non-transparent background up from the point paints it.
        let painter = document.elementFromPoint(box.left + box.width / 2, box.bottom - 2);
        while (
          painter !== null &&
          getComputedStyle(painter).backgroundColor === "rgba(0, 0, 0, 0)"
        ) {
          painter = painter.parentElement;
        }
        return {
          row: getComputedStyle(rowElement).backgroundColor,
          belowText: painter === null ? "none" : getComputedStyle(painter).backgroundColor,
        };
      },
      await row.elementHandle(),
    );

    expect(backgrounds.belowText).toBe(backgrounds.row);
  });

  test("o resumo mostra o dinheiro do período e leva ao extrato do dia escolhido", async ({
    page,
  }) => {
    await signIn(page, DEMO_USER);
    // The summary's chart, with its tools; daily periods pick a day from the keyboard.
    await gotoHydrated(page, "/financeiro?period=30d");
    await expect(page.getByText("Lucro no período")).toBeVisible();
    await expect(page.getByText(/^Você vendeu R\$/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Baixar planilha ou relatório" })).toBeVisible();
    const chart = page.getByRole("figure", { name: /^Gráfico: receita e lucro/ });
    await chart.locator(".recharts-surface").focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/day=\d{4}-\d{2}-\d{2}/);
    // The summary lists no orders: the statement is its own page, with the same day.
    await expect(page.getByLabel("Financeiro por pedido")).toHaveCount(0);
    const statement = page.getByRole("link", { name: "Ver extrato" });
    await expect(statement).toHaveAttribute("href", /day=\d{4}-\d{2}-\d{2}/);
    await statement.click();
    await expect(page).toHaveURL(/\/financeiro\/extrato\?.*day=\d{4}-\d{2}-\d{2}/);
    await page.getByRole("button", { name: "Ver o período todo" }).click();
    await expect(page).not.toHaveURL(/day=/);
  });

  test("o extrato ordena, filtra, pagina e exporta CSV com os mesmos filtros", async ({ page }) => {
    await signIn(page, DEMO_USER);
    await gotoHydrated(page, "/financeiro/extrato?period=180d");
    await expect(page.getByRole("textbox", { name: /^Página, de 1 a/ })).toHaveValue("1");

    await setListSort(page, "Maior lucro");
    await expect(page).toHaveURL(/sort=profit/);
    await expect(page).toHaveURL(/direction=desc/);

    await page.getByRole("button", { name: "Próxima" }).click();
    await expect(page).toHaveURL(/page=2/);
    await expect(page.getByRole("textbox", { name: /^Página, de 1 a/ })).toHaveValue("2");

    await setListFilters(page, { choose: { Etapa: "Cancelados e devolvidos" } });
    await expect(page).toHaveURL(/stage=issue/);
    await expect(page).not.toHaveURL(/page=2/);
    // Only cancelled and returned orders carry a status badge, so the list now shows one per row.
    await expect(
      page.getByLabel("Financeiro por pedido").getByRole("button").first(),
    ).toContainText(/Cancelado|Devolvido/);

    await page.getByRole("button", { name: "Baixar planilha ou relatório" }).click();
    await expect(page.getByRole("menuitem", { name: /Relatório com gráficos/ })).toBeVisible();
    const exportLink = page.getByRole("menuitem", { name: /Planilha dos pedidos/ });
    await expect(exportLink).toHaveAttribute("href", /stage=issue/);
    const downloadPromise = page.waitForEvent("download");
    await exportLink.click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(
      /^financeiro-\d{4}-\d{2}-\d{2}-a-\d{4}-\d{2}-\d{2}\.csv$/,
    );
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.from(chunk));
    }
    const csv = Buffer.concat(chunks).toString("utf8");
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toContain("Data do pedido;Pago em;Pedido;Loja;Comprador;Situação");
    expect(lines.length).toBeGreaterThan(1);
    expect(
      lines.slice(1).every((line) => line.includes(";Devolvido;") || line.includes(";Cancelado;")),
    ).toBe(true);
  });

  test("mostra estado vazio para conta sem pedidos", async ({ page }) => {
    await signUp(page, "Revendedor Sem Pedidos");
    await gotoHydrated(page, "/financeiro/extrato");
    await expect(page.getByText("Nenhuma venda ainda").filter({ visible: true })).toBeVisible();
  });

  // Notifications and old bookmarks linked a search on the summary's address.
  test("um link antigo com busca de pedido abre o extrato", async ({ page }) => {
    await signIn(page, DEMO_USER);
    await gotoHydrated(page, "/financeiro?period=30d&query=SIM-");
    await expect(page).toHaveURL(/\/financeiro\/extrato\?.*query=SIM-/);
    await expect(page.getByRole("heading", { level: 1, name: "Extrato" })).toBeVisible();
  });

  test("bloqueia a exportação sem sessão", async ({ request }) => {
    const response = await request.get("/api/financeiro/exportar");
    expect(response.status()).toBe(401);
  });
});

test.describe("avisos", () => {
  test("o sino lista vendas recentes e zera os não lidos ao abrir", async ({ page }) => {
    await signIn(page, DEMO_USER);
    // Its own sale first: "Limpar tudo" may have emptied the demo account's bell earlier.
    await simulateSale(page);
    await expect(async () => {
      await gotoHydrated(page, "/dashboard");
      await page.getByRole("button", { name: /^Notificações/ }).click();
      await expect(page.getByText("Notificações", { exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: /Nova venda de R\$/ }).first()).toBeVisible({
        timeout: 2000,
      });
    }).toPass({ timeout: 30_000 });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Notificações", exact: true })).toBeVisible();
  });

  test("keeps the sale badge clear of the product icon and its variant dot", async ({ page }) => {
    await signIn(page, DEMO_USER);
    await simulateSale(page);
    const sale = page.getByRole("link", { name: /Nova venda de R\$/ }).first();
    await expect(async () => {
      await gotoHydrated(page, "/dashboard");
      await page.getByRole("button", { name: /^Notificações/ }).click();
      await expect(sale).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 30_000 });

    // The mark is the product tile plus the sale badge overlaid on its bottom-right corner.
    const [tile, badge] = await sale.locator(":scope > span:first-child > span").all();
    if (tile === undefined || badge === undefined) {
      throw new Error("Expected the sale mark to hold a product tile and a badge");
    }
    test.skip((await tile.locator("img").count()) > 0, "The sold product has a photo");
    // The tile's variant dot would sit right under the badge.
    await expect(tile.locator("span.rounded-full")).toHaveCount(0);

    const iconBox = await tile.locator("svg").boundingBox();
    const badgeBox = await badge.boundingBox();
    if (iconBox === null || badgeBox === null) {
      throw new Error("Expected the product icon and the badge to be rendered");
    }
    // The badge is a circle with a 2px ring: its edge must stay off the icon's box corner.
    const ring = 2;
    const radius = badgeBox.width / 2 + ring;
    const centerX = badgeBox.x + badgeBox.width / 2;
    const centerY = badgeBox.y + badgeBox.height / 2;
    const cornerX = iconBox.x + iconBox.width;
    const cornerY = iconBox.y + iconBox.height;
    expect(Math.hypot(centerX - cornerX, centerY - cornerY)).toBeGreaterThan(radius);
  });

  test("one Escape closes the bell panel, even with the sound toggle's hint", async ({ page }) => {
    await signIn(page, DEMO_USER);
    await gotoHydrated(page, "/dashboard");
    await page.getByRole("button", { name: /^Notificações/ }).click();
    const soundToggle = page.getByRole("button", { name: "Som das notificações" });
    await expect(soundToggle).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(soundToggle).toBeHidden();
    await expect(page.getByRole("button", { name: /^Notificações/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  test("conta nova só tem o lembrete do próximo passo do cadastro", async ({ page }) => {
    await signUp(page, "Revendedor Sem Avisos");
    await gotoHydrated(page, "/onboarding");
    // One unread item: the setup reminder, and nothing else.
    await page.getByRole("button", { name: "Notificações: 1 nova", exact: true }).click();
    await expect(page.getByText(/^Falta um passo do cadastro:/)).toBeVisible();
  });
});

test.describe("busca global", () => {
  test("Ctrl+K opens the selected order directly in operations", async ({ page }) => {
    await signIn(page, DEMO_USER);
    await gotoHydrated(page, "/dashboard");
    const input = page.getByPlaceholder("Produto, publicação ou pedido");
    // The root marks hydration before the header's shortcut listener may be attached, so a
    // press that lands too early is retried instead of failing the run.
    // Ctrl+K toggles the palette, so it is pressed again only while the input is still hidden.
    await expect(async () => {
      if (!(await input.isVisible())) {
        await page.keyboard.press("Control+k");
      }
      await expect(input).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 15_000 });
    await input.fill("financeiro");
    await expect(page.getByRole("option", { name: /Financeiro/ })).toBeVisible();
    await input.fill("MOCK-ORD-0000");
    const order = page.getByRole("option", { name: /^MOCK-ORD-0000/ }).first();
    await expect(order).toBeVisible();
    const externalOrderId = (await order.innerText()).match(/MOCK-ORD-\d+/)?.[0];
    if (externalOrderId === undefined) throw new Error("Missing search result order number");
    const profile = new URL(page.url()).searchParams.get("perfil");
    await order.click();
    await expect(page).toHaveURL(/\/pedidos\/[0-9a-f-]{36}(?:\?|$)/);
    await expect(
      page.getByRole("heading", { name: `Pedido ${externalOrderId}`, exact: true }),
    ).toBeVisible();
    expect(new URL(page.url()).searchParams.get("perfil")).toBe(profile);
  });
});
