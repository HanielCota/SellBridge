import { describe, expect, test } from "vitest";
import { teamRefundAction, teamRefundLines } from "./team-refund-copy";

const REFUND = {
  actionable: true,
  orderNumber: "2000123",
  resellerName: "Loja Azul",
  supplierName: "Fornecedor Sul",
} as const;
const WHEN = { amount: "R$ 48,27", day: "26/12/2026 às 10:00" };

describe("teamRefundLines", () => {
  test("asks the team to check with the supplier before a late refund", () => {
    const lines = teamRefundLines({ ...REFUND, state: "late" }, WHEN);

    expect(lines[0]).toContain("Fornecedor Sul não enviou o pedido 2000123 no prazo");
    expect(lines[1]).toBe("Confira com o fornecedor antes: devolva só se o produto não saiu.");
  });

  test("says what happens to the money while Shopee decides on a cancellation", () => {
    const lines = teamRefundLines({ ...REFUND, state: "cancel_review", actionable: false }, WHEN);

    expect(lines[0]).toContain("a Shopee ainda não decidiu");
    expect(lines[1]).toContain("o dinheiro volta sozinho para Loja Azul");
  });

  test("never says a refund was made while Asaas has not confirmed it", () => {
    const [line] = teamRefundLines({ ...REFUND, state: "asked", actionable: false }, WHEN);

    expect(line).toMatch(/^Devolução pedida em/);
    expect(line).toContain("só aparece como feita quando o Asaas confirmar");
  });

  test("sends a refusal that cannot be asked again to the manual steps", () => {
    const [line] = teamRefundLines({ ...REFUND, state: "refused", actionable: false }, WHEN);

    expect(line).toContain("devolução manual está em Problemas");
  });
});

describe("teamRefundAction", () => {
  test("writes out that the parcel is cancelled and the sale stays open at the channel", () => {
    const action = teamRefundAction({ ...REFUND, state: "late" }, WHEN.amount);

    expect(action.button).toBe("Devolver ao revendedor");
    expect(action.consequence).toContain("O envio é cancelado");
    expect(action.consequence).toContain("quem cancela lá é o revendedor");
  });

  test("offers to ask again only what Asaas refused", () => {
    expect(teamRefundAction({ ...REFUND, state: "refused" }, WHEN.amount).button).toBe(
      "Pedir de novo ao Asaas",
    );
  });
});
