import { AppError } from "@sellbridge/shared/errors";
import { describe, expect, it } from "vitest";
import { isSignedOutError, shouldRetryQuery } from "./signed-out-error";

describe("isSignedOutError", () => {
  it("recognizes a signed-out refusal", () => {
    expect(isSignedOutError(new AppError("UNAUTHORIZED", "Entre de novo."))).toBe(true);
  });

  it("leaves other refusals and network failures alone", () => {
    expect(isSignedOutError(new AppError("FORBIDDEN", "Sem permissão."))).toBe(false);
    expect(isSignedOutError(new TypeError("Failed to fetch"))).toBe(false);
    expect(isSignedOutError({ code: "UNAUTHORIZED" })).toBe(false);
    expect(isSignedOutError(null)).toBe(false);
  });
});

describe("shouldRetryQuery", () => {
  it("never asks again after a refusal", () => {
    expect(shouldRetryQuery(0, new AppError("UNAUTHORIZED", "Entre de novo."))).toBe(false);
    expect(shouldRetryQuery(0, new AppError("FORBIDDEN", "Sem permissão."))).toBe(false);
    expect(shouldRetryQuery(0, new AppError("VALIDATION", "Preço inválido."))).toBe(false);
  });

  it("asks once more after a failure that may pass", () => {
    expect(shouldRetryQuery(0, new TypeError("Failed to fetch"))).toBe(true);
    expect(shouldRetryQuery(0, new AppError("EXTERNAL_PROVIDER", "Shopee fora."))).toBe(true);
    expect(shouldRetryQuery(1, new TypeError("Failed to fetch"))).toBe(false);
  });
});
