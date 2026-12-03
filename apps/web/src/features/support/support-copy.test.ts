import { describe, expect, it } from "vitest";
import { responsePromise } from "./support-copy";

describe("responsePromise", () => {
  it("states the support hours, never a business-day promise", () => {
    expect(responsePromise("normal")).toBe(
      "Atendimento todos os dias, das 8h às 18h (horário de Brasília). A resposta chega aqui e nas notificações.",
    );
  });

  it("leaves the out-of-hours notice to its own line", () => {
    expect(responsePromise("normal")).not.toContain("fora do horário");
    expect(responsePromise("high")).not.toContain("fora do horário");
  });

  it("tells an urgent case it goes first", () => {
    expect(responsePromise("high").startsWith("Casos como o seu são respondidos primeiro.")).toBe(
      true,
    );
  });
});
