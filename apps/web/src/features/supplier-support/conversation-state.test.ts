import { describe, expect, it } from "vitest";
import { canWrite, conversationState } from "./conversation-state";

describe("conversationState", () => {
  it("says the supplier wrote first, not answered, until the store writes", () => {
    expect(conversationState("reseller", "answered", false).headline).toBe(
      "O fornecedor escreveu para você",
    );
    expect(conversationState("supplier", "answered", false).headline).toBe("Mensagem enviada");
    expect(conversationState("reseller", "answered", true).headline).toBe("O fornecedor respondeu");
  });

  it("tells each side who the conversation waits for", () => {
    expect(conversationState("reseller", "open").headline).toBe("Aguardando o fornecedor");
    expect(conversationState("supplier", "open").headline).toBe("Esperando sua resposta");
  });

  it("warns about the auto-close once the supplier answered", () => {
    expect(conversationState("reseller", "answered").detail).toMatch(/7 dias/);
    expect(conversationState("supplier", "answered").detail).toMatch(/7 dias/);
  });
});

describe("canWrite", () => {
  it("lets the store reopen a resolved conversation but not the supplier", () => {
    expect(canWrite("reseller", "closed")).toBe(true);
    expect(canWrite("supplier", "closed")).toBe(false);
    expect(canWrite("supplier", "open")).toBe(true);
  });
});
