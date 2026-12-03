import { describe, expect, test } from "vitest";
import {
  apiKeyFormatProblem,
  documentTakenMessage,
  isDocumentTakenRefusal,
  shownDocument,
} from "./own-asaas-account";

const SANDBOX_KEY = "$aact_hmlg_000MzkwODA2MWY2OGM3MWRlMDU2NWM3MzJlNzZmNGZhZGY6OjA";
const PRODUCTION_KEY = "$aact_prod_000MzkwODA2MWY2OGM3MWRlMDU2NWM3MzJlNzZmNGZhZGY6OjA";

describe("apiKeyFormatProblem", () => {
  test("takes a pasted production key, spaces around it included", () => {
    expect(apiKeyFormatProblem(`  ${PRODUCTION_KEY} `, false)).toBeNull();
  });

  test("asks for the key when nothing was pasted", () => {
    expect(apiKeyFormatProblem("   ", false)).toContain("Cole a chave de API");
  });

  test("explains what an Asaas key looks like when the text is something else", () => {
    expect(apiKeyFormatProblem("0b0e5f0c-1a2b-4c3d-8e4f-5a6b7c8d9e0f", false)).toContain(
      "começa com $aact_",
    );
  });

  test("refuses a sandbox key on the real site", () => {
    expect(apiKeyFormatProblem(SANDBOX_KEY, false)).toContain("ambiente de testes do Asaas");
  });

  test("refuses a real key on the test site", () => {
    expect(apiKeyFormatProblem(PRODUCTION_KEY, true)).toContain("site de testes");
  });

  test("takes a sandbox key on the test site", () => {
    expect(apiKeyFormatProblem(SANDBOX_KEY, true)).toBeNull();
  });
});

describe("shownDocument", () => {
  test("shows a CNPJ with its dots and dashes", () => {
    expect(shownDocument("12345678000190")).toBe("12.345.678/0001-90");
  });
});

describe("isDocumentTakenRefusal", () => {
  test("recognizes Asaas saying the CNPJ is already in use", () => {
    expect(isDocumentTakenRefusal(["O CPF/CNPJ informado já está em uso."])).toBe(true);
  });

  test("recognizes Asaas saying the CNPJ already has an account", () => {
    expect(isDocumentTakenRefusal(["Já existe uma conta cadastrada com este CNPJ."])).toBe(true);
  });

  test("does not take a refused field for a taken CNPJ", () => {
    expect(isDocumentTakenRefusal(["O CPF/CNPJ informado é inválido."])).toBe(false);
  });

  test("does not take another field already in use for a taken CNPJ", () => {
    expect(isDocumentTakenRefusal(["O email informado já está em uso."])).toBe(false);
  });
});

describe("documentTakenMessage", () => {
  test("points to connecting the own account once that option is on", () => {
    expect(documentTakenMessage(true)).toContain("Conectar minha conta do Asaas");
  });

  test("says the team will help while the option is off", () => {
    expect(documentTakenMessage(false)).toContain("Nossa equipe já foi avisada");
  });
});
