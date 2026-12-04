import { expect, test } from "@playwright/test";
import { DEMO_USER, gotoHydrated, signIn } from "./helpers";

/** Pages whose client code calls `toSorted`, `toReversed` or `findLast`. */
const PAGES_USING_NEW_ARRAY_METHODS = ["/lojas", "/suporte", "/dashboard"];

test("pages still load in a browser without the newer array methods", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.addInitScript(() => {
    for (const name of [
      "toSorted",
      "toReversed",
      "toSpliced",
      "with",
      "findLast",
      "findLastIndex",
    ]) {
      Reflect.deleteProperty(Array.prototype, name);
    }
    Reflect.deleteProperty(AbortSignal, "timeout");
  });

  await signIn(page, DEMO_USER);
  for (const path of PAGES_USING_NEW_ARRAY_METHODS) {
    await gotoHydrated(page, path);
    await expect(page.getByRole("main")).toBeVisible();
  }

  expect(pageErrors.filter((message) => message.includes("is not a function"))).toEqual([]);
  expect(await page.evaluate(() => typeof [].toSorted)).toBe("function");
});
