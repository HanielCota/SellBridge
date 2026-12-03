import { describe, expect, test } from "vitest";
import { nextPage } from "./next-page";

describe("nextPage", () => {
  test("asks for the next page while there are more", () => {
    const next = nextPage({ page: 1, totalPages: 3 });

    expect(next).toBe(2);
  });

  test("stops on the last page", () => {
    const next = nextPage({ page: 3, totalPages: 3 });

    expect(next).toBeUndefined();
  });
});
