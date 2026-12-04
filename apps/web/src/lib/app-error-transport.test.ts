import { AppError, isAppError } from "@sellbridge/shared/errors";
import { describe, expect, it } from "vitest";
import { appErrorTransport } from "./app-error-transport";

describe("appErrorTransport", () => {
  it("delivers a server refusal to the browser with its code", () => {
    const refusal = new AppError("UNAUTHORIZED", "Você precisa estar autenticado");

    const delivered = appErrorTransport.fromSerializable(appErrorTransport.toSerializable(refusal));

    expect(isAppError(delivered)).toBe(true);
    expect(delivered.code).toBe("UNAUTHORIZED");
    expect(delivered.message).toBe("Você precisa estar autenticado");
  });

  it("sends only the code and the message, never the cause", () => {
    const failure = new AppError("EXTERNAL_PROVIDER", "A Shopee não respondeu.", {
      cause: new Error("connect ECONNREFUSED 10.0.0.5:443"),
      details: { status: 502 },
    });

    const sent = appErrorTransport.toSerializable(failure);

    expect(sent).toEqual({ code: "EXTERNAL_PROVIDER", message: "A Shopee não respondeu." });
  });

  it("handles only AppError, leaving router signals and plain errors to the defaults", () => {
    expect(appErrorTransport.test(new AppError("NOT_FOUND", "Pedido não encontrado."))).toBe(true);
    expect(appErrorTransport.test(new Error("boom"))).toBe(false);
  });
});
