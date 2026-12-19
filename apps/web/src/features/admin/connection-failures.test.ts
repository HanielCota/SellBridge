import { describe, expect, it } from "vitest";
import { failureText } from "./connection-failures";

const SEEN = { count: 1, lastSeenAt: new Date("2026-12-07T15:00:00Z") };

describe("failureText for the team", () => {
  it("keeps Shopee's words and error name next to the plain explanation", () => {
    const group = {
      ...SEEN,
      code: "product.error_param_item_status",
      message: "Item status error.",
    };

    expect(failureText("shopee", group)).toBe(
      `A Shopee recusou este anúncio, e tentar de novo sem mudar nada não resolve. Chame o suporte: a equipe vê o motivo exato da Shopee e te diz o que mudar. A Shopee disse: "Item status error." (código product.error_param_item_status).`,
    );
  });

  it("keeps Shopee's words even when the seller reads a translated explanation", () => {
    const group = { ...SEEN, code: "error_kyc_auth", message: "No permission seller registration" };

    expect(failureText("shopee", group)).toContain(
      'A Shopee disse: "No permission seller registration" (código error_kyc_auth).',
    );
  });

  it("tells the team a missing measure unit is the supplier's fiscal data, with Shopee's words", () => {
    const group = {
      ...SEEN,
      code: "product.error_busi",
      message: "MEASURE_UNIT is mandatory, please check.",
    };

    expect(failureText("shopee", group)).toBe(
      'Falta a unidade de medida do produto nos dados fiscais do cadastro do fornecedor. A Shopee disse: "MEASURE_UNIT is mandatory, please check." (código product.error_busi).',
    );
  });

  it("asks the team to wait only for a passing Shopee failure", () => {
    const group = { ...SEEN, code: "error_system_busy", message: "System busy." };

    expect(failureText("shopee", group)).toContain("Tente de novo daqui a pouco.");
  });

  it("gives the error name alone when Shopee sent no words", () => {
    const group = { ...SEEN, code: "error_param", message: " " };

    expect(failureText("shopee", group)).toBe(
      `A Shopee recusou este anúncio, e tentar de novo sem mudar nada não resolve. Chame o suporte: a equipe vê o motivo exato da Shopee e te diz o que mudar. Código da Shopee: error_param.`,
    );
  });
});
