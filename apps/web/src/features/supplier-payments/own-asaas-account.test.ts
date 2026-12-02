import { describe, expect, test } from "vitest";
import { documentTakenMessage, isDocumentTakenRefusal, readOwnWalletId } from "./own-asaas-account";

const PLATFORM_WALLET = "11111111-2222-4333-8444-555555555555";

describe("readOwnWalletId", () => {
  test("keeps a pasted wallet id trimmed and in lower case", () => {
    expect(readOwnWalletId("  0B0E5F0C-1A2B-4C3D-8E4F-5A6B7C8D9E0F ", PLATFORM_WALLET)).toEqual({
      walletId: "0b0e5f0c-1a2b-4c3d-8e4f-5a6b7c8d9e0f",
    });
  });

  test("asks for the wallet id when nothing was typed", () => {
    expect(readOwnWalletId("   ", PLATFORM_WALLET)).toEqual({
      problem: expect.stringContaining("Informe o Wallet ID"),
    });
  });

  test("explains the format when the text is not a wallet id", () => {
    expect(readOwnWalletId("minha-carteira", PLATFORM_WALLET)).toEqual({
      problem: expect.stringContaining("36 letras e números"),
    });
  });

  test("refuses SellBridge's own wallet", () => {
    expect(readOwnWalletId(PLATFORM_WALLET.toUpperCase(), PLATFORM_WALLET)).toEqual({
      problem: expect.stringContaining("do SellBridge"),
    });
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
  test("points to the own-account option once it is on", () => {
    expect(documentTakenMessage(true)).toContain("Já tenho conta no Asaas");
  });

  test("says the team will help while the own-account option is off", () => {
    expect(documentTakenMessage(false)).toContain("Nossa equipe já foi avisada");
  });
});
