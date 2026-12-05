import { describe, expect, it } from "vitest";
import { blingCompanyProblem } from "./bling-company.ts";

const COMPANY_CNPJ = "45723174000110";

describe("blingCompanyProblem", () => {
  it("accepts the company's own Bling, written with Bling's punctuation", () => {
    const problem = blingCompanyProblem("45.723.174/0001-10", COMPANY_CNPJ);

    expect(problem).toBeNull();
  });

  it("accepts a letter CNPJ whatever the case Bling writes it in", () => {
    const problem = blingCompanyProblem("12.abc.345/01de-35", "12ABC34501DE35");

    expect(problem).toBeNull();
  });

  it("names the other company's CNPJ and the company's own when they differ", () => {
    const problem = blingCompanyProblem("11.222.333/0001-81", COMPANY_CNPJ);

    expect(problem).toBe(
      "O Bling conectado é de outra empresa, CNPJ 11.222.333/0001-81, e as notas precisam sair pela sua empresa, CNPJ 45.723.174/0001-10.",
    );
  });

  it("refuses a Bling without a CNPJ", () => {
    const problem = blingCompanyProblem(null, COMPANY_CNPJ);

    expect(problem).toBe(
      "O Bling conectado não tem CNPJ cadastrado, e as notas precisam sair pela sua empresa, CNPJ 45.723.174/0001-10.",
    );
  });
});
