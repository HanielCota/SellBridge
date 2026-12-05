import { describe, expect, test } from "vitest";

import { CONNECTION_ERROR_MESSAGE } from "@/lib/errors";

import { labelFailure } from "./label-failure";

describe("labelFailure", () => {
  test("never shows the marketplace's technical reason", () => {
    const failure = labelFailure(new Error("Número de pedido inválido"));

    expect(failure.headline).not.toContain("inválido");
    expect(failure.headline).toContain("Não conseguimos trazer a etiqueta");
  });

  test("tells the reseller to check the internet when the browser could not connect", () => {
    const failure = labelFailure(new TypeError("Failed to fetch"));

    expect(failure.headline).toBe(CONNECTION_ERROR_MESSAGE);
  });

  test("always says what to do next", () => {
    expect(labelFailure("anything").nextStep).toContain("digite o endereço");
  });
});
