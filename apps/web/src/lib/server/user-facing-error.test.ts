import { AppError, validationError } from "@sellbridge/shared/errors";
import { notFound, redirect } from "@tanstack/react-router";
import { APIError } from "better-auth/api";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { UNEXPECTED_ERROR_MESSAGE } from "@/lib/errors";
import { toUserFacingError } from "./user-facing-error";

/** What TanStack Start throws when a server function's validator rejects the input. */
function rejectedInput(schema: z.ZodType, input: unknown): Error {
  const result = schema.safeParse(input);
  if (result.success) {
    throw new Error("expected the input to be rejected");
  }
  return new Error(JSON.stringify(result.error.issues, undefined, 2));
}

describe("toUserFacingError", () => {
  it("keeps an error the app raised on purpose", () => {
    const error = validationError("CEP não encontrado. Confira o número digitado.");
    expect(toUserFacingError(error)).toEqual({ error, isUnexpected: false });
  });

  it("turns rejected input into the first message written in the schema", () => {
    const schema = z.object({ street: z.string().min(1, "Informe a rua") });
    const result = toUserFacingError(rejectedInput(schema, { street: "" }));
    expect(result.isUnexpected).toBe(false);
    expect(result.error).toBeInstanceOf(AppError);
    expect(result.error).toMatchObject({ message: "Informe a rua" });
  });

  it("hides a bug behind the generic message", () => {
    const result = toUserFacingError(
      new TypeError("Cannot read properties of undefined (reading 'replace')"),
    );
    expect(result.isUnexpected).toBe(true);
    expect(result.error).toMatchObject({ message: UNEXPECTED_ERROR_MESSAGE });
  });

  it("hides a plain error whose message only looks like JSON", () => {
    const result = toUserFacingError(new Error("[not json"));
    expect(result.isUnexpected).toBe(true);
  });

  it("hides something thrown that is not an Error", () => {
    expect(toUserFacingError("boom").isUnexpected).toBe(true);
  });

  it("lets router redirects and not-found through", () => {
    const redirection = redirect({ to: "/onboarding" });
    const missing = notFound();
    expect(toUserFacingError(redirection)).toEqual({ error: redirection, isUnexpected: false });
    expect(toUserFacingError(missing)).toEqual({ error: missing, isUnexpected: false });
  });
});

/** A refusal shaped the way Better Auth raises it (`APIError.from` with one of its error codes). */
function betterAuthRefusal(
  status: "BAD_REQUEST" | "FORBIDDEN" | "NOT_FOUND",
  code: string,
  message: string,
): APIError {
  return APIError.from(status, { code, message });
}

describe("toUserFacingError with Better Auth refusals", () => {
  it("tells the admin the e-mail belongs to another account", () => {
    const refusal = betterAuthRefusal(
      "BAD_REQUEST",
      "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL",
      "User already exists. Use another email.",
    );

    const result = toUserFacingError(refusal);

    expect(result.isUnexpected).toBe(false);
    expect(result.error).toBeInstanceOf(AppError);
    expect(result.error).toMatchObject({
      code: "CONFLICT",
      message: "Já existe outra conta com este e-mail. Use outro endereço.",
    });
  });

  it("says how to write a valid e-mail", () => {
    const refusal = betterAuthRefusal("BAD_REQUEST", "INVALID_EMAIL", "Invalid email");

    const result = toUserFacingError(refusal);

    expect(result.error).toMatchObject({
      message: "E-mail inválido. Confira se está no formato nome@exemplo.com.",
    });
  });

  it("asks to reload when the account no longer exists", () => {
    const refusal = betterAuthRefusal("NOT_FOUND", "USER_NOT_FOUND", "User not found");

    const result = toUserFacingError(refusal);

    expect(result.error).toMatchObject({
      code: "NOT_FOUND",
      message: "Esta conta não existe mais. Atualize a página e confira a lista de clientes.",
    });
  });

  it("explains a missing permission as a forbidden refusal", () => {
    const refusal = betterAuthRefusal(
      "FORBIDDEN",
      "YOU_ARE_NOT_ALLOWED_TO_CHANGE_USERS_ROLE",
      "You are not allowed to change users role",
    );

    const result = toUserFacingError(refusal);

    expect(result.error).toMatchObject({
      code: "FORBIDDEN",
      message: "Sua conta não tem permissão para isso. Peça a um dono da plataforma.",
    });
  });

  it("refuses blocking your own account in Portuguese", () => {
    const refusal = betterAuthRefusal(
      "BAD_REQUEST",
      "YOU_CANNOT_BAN_YOURSELF",
      "You cannot ban yourself",
    );

    const result = toUserFacingError(refusal);

    expect(result.error).toMatchObject({ message: "Você não pode bloquear a sua própria conta." });
  });

  it("asks to pick a role from the list when the role does not exist", () => {
    const refusal = betterAuthRefusal(
      "BAD_REQUEST",
      "YOU_ARE_NOT_ALLOWED_TO_SET_NON_EXISTENT_VALUE",
      "You are not allowed to set a non-existent role value",
    );

    const result = toUserFacingError(refusal);

    expect(result.error).toMatchObject({
      message: "Papel inválido. Escolha um dos papéis da lista.",
    });
  });

  it("keeps an unknown Better Auth code behind the generic message", () => {
    const refusal = betterAuthRefusal("BAD_REQUEST", "SOMETHING_NEW", "Something new");

    const result = toUserFacingError(refusal);

    expect(result.isUnexpected).toBe(true);
    expect(result.error).toMatchObject({ message: UNEXPECTED_ERROR_MESSAGE });
  });

  it("keeps a Better Auth error without a code behind the generic message", () => {
    const result = toUserFacingError(new APIError("BAD_REQUEST", { message: "user not found" }));

    expect(result.isUnexpected).toBe(true);
  });
});
