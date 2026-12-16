import { describe, expect, it } from "vitest";
import { confirmationLandingUrl } from "./confirmation-landing.ts";

describe("confirmationLandingUrl", () => {
  it("lands on the sign-in with the token, keeping where the person goes next", () => {
    const landing = confirmationLandingUrl(
      "/login?emailConfirmado=true&redirect=%2Fonboarding",
      "abc.def",
    );

    expect(landing).toBe("/login?emailConfirmado=true&redirect=%2Fonboarding&confirmacao=abc.def");
  });

  it.each(["https://evil.example/login", "//evil.example/login", "/dashboard", undefined])(
    "falls back to the usual sign-in for the callback %s",
    (callbackURL) => {
      const landing = confirmationLandingUrl(callbackURL, "abc.def");

      expect(landing).toBe(
        "/login?emailConfirmado=true&redirect=%2Fonboarding&confirmacao=abc.def",
      );
    },
  );
});
