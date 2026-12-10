import {
  APP_PERMISSION_MISSING_CAUSE,
  marketplaceAuthError,
  marketplaceError,
} from "@sellbridge/marketplaces";
import { describe, expect, it } from "vitest";
import { claimSweepFailureReason } from "./claim-sweep-failure.ts";

describe("claimSweepFailureReason", () => {
  it("names the store-side causes of a 403 refusal", () => {
    const refused = marketplaceError("O Mercado Livre respondeu com erro 403.", {
      retryable: false,
      status: 403,
    });

    const reason = claimSweepFailureReason(refused);

    expect(reason).toContain("erro 403");
    expect(reason).toContain("inativa ou suspensa");
    expect(reason).toContain("validação de dados");
  });

  it("names the app permission to turn on when the policy agent refused", () => {
    const refused = marketplaceError("sem a permissão", {
      retryable: false,
      status: 403,
      causes: [APP_PERMISSION_MISSING_CAUSE],
    });

    const reason = claimSweepFailureReason(refused);

    expect(reason).toContain("Comunicação pré e pós-venda");
    expect(reason).toContain("DevCenter");
    expect(reason).toContain("titular");
  });

  it("tells the reseller to reconnect when the store lost its access", () => {
    const reason = claimSweepFailureReason(marketplaceAuthError());

    expect(reason).toContain("conectar a loja de novo em Lojas");
  });

  it("keeps the status and message of any other marketplace refusal", () => {
    const failed = marketplaceError("Fora do ar", { retryable: true, status: 503 });

    const reason = claimSweepFailureReason(failed);

    expect(reason).toBe(
      "O Mercado Livre respondeu com erro 503 ao ler as reclamações desta loja: Fora do ar",
    );
  });

  it("keeps the message of a failure that is not a marketplace refusal", () => {
    const reason = claimSweepFailureReason(new Error("Chave de acesso ilegível"));

    expect(reason).toBe("As reclamações desta loja não foram lidas: Chave de acesso ilegível");
  });
});
