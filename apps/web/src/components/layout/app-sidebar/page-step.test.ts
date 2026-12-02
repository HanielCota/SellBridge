import { describe, expect, it } from "vitest";
import { footPageTrailOf, pageStepOf } from "./page-step";

describe("pageStepOf", () => {
  it("names the pages that open from a menu page", () => {
    expect(pageStepOf("/fornecedor/painel/conferir")).toBe("Conferir com leitor");
    expect(pageStepOf("/suporte/novo")).toBe("Novo chamado");
    expect(pageStepOf("/suporte/revendedores/relatorio")).toBe("Relatório");
    expect(pageStepOf("/fornecedor/painel/relatorio")).toBe("Relatório");
    expect(pageStepOf("/suporte/conversas/abc123")).toBe("Conversa");
    expect(pageStepOf("/suporte/abc123")).toBe("Chamado");
  });

  it("adds no step to the menu pages themselves", () => {
    expect(pageStepOf("/suporte/revendedores")).toBeUndefined();
    expect(pageStepOf("/suporte/fornecedores")).toBeUndefined();
    expect(pageStepOf("/fornecedor/painel/pedidos")).toBeUndefined();
  });
});

describe("footPageTrailOf", () => {
  it("names the settings page", () => {
    expect(footPageTrailOf("/configuracoes")).toEqual(["Configurações"]);
  });

  it("adds the step of a page under support", () => {
    expect(footPageTrailOf("/suporte/novo")).toEqual(["Suporte", "Novo chamado"]);
    expect(footPageTrailOf("/suporte/fornecedores")).toEqual(["Suporte"]);
  });

  it("leaves other pages without a trail", () => {
    expect(footPageTrailOf("/fornecedor/painel/conferir")).toEqual([]);
    expect(footPageTrailOf("/configuracoes-antigas")).toEqual([]);
  });
});
