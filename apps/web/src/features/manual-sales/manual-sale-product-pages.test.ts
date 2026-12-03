import { describe, expect, test } from "vitest";
import { nextProductPage } from "./manual-sale-product-pages";

const PAGE_SIZE = 6;

describe("nextProductPage", () => {
  test("reaches every product of a catalog bigger than eight", () => {
    const totalProducts = 20;
    const totalPages = Math.ceil(totalProducts / PAGE_SIZE);
    const shown: number[] = [];

    let page: number | undefined = 1;
    while (page !== undefined) {
      const first = (page - 1) * PAGE_SIZE;
      const onPage = Math.min(PAGE_SIZE, totalProducts - first);
      shown.push(...Array.from({ length: onPage }, (_, offset) => first + offset));
      page = nextProductPage({ page, totalPages });
    }

    expect(shown).toHaveLength(totalProducts);
  });

  test("stops at the last page", () => {
    const next = nextProductPage({ page: 4, totalPages: 4 });

    expect(next).toBeUndefined();
  });

  test("stops at the server's page limit and lets the search narrow the rest", () => {
    const next = nextProductPage({ page: 50, totalPages: 120 });

    expect(next).toBeUndefined();
  });
});
