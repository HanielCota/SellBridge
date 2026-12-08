import { describe, expect, it } from "vitest";
import { unlockMessage } from "./unlock-message";

describe("unlockMessage", () => {
  it("says nothing once the tab opened", () => {
    expect(unlockMessage({ status: "unlocked" })).toBeNull();
  });

  it("tells a wrong password apart from a missing configuration", () => {
    expect(unlockMessage({ status: "wrong_password" })).toMatch(/^Senha incorreta/);
    expect(unlockMessage({ status: "not_configured" })).toMatch(/ainda não foi configurada/);
  });

  it("rounds the wait up to whole minutes", () => {
    expect(unlockMessage({ status: "too_many_tries", retryAfterSeconds: 61 })).toBe(
      "Muitas tentativas seguidas. Tente de novo em 2 minutos.",
    );
    expect(unlockMessage({ status: "too_many_tries", retryAfterSeconds: 5 })).toBe(
      "Muitas tentativas seguidas. Tente de novo em 1 minuto.",
    );
  });
});
