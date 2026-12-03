import {
  type AppError,
  conflictError,
  forbiddenError,
  notFoundError,
  validationError,
} from "@sellbridge/shared/errors";
import { APIError } from "better-auth/api";

const EMAIL_TAKEN_MESSAGE = "Já existe outra conta com este e-mail. Use outro endereço.";
const NO_PERMISSION_MESSAGE =
  "Sua conta não tem permissão para isso. Peça a um dono da plataforma.";
const INVALID_ROLE_MESSAGE = "Papel inválido. Escolha um dos papéis da lista.";

/**
 * Refusals Better Auth raises from the endpoints the admin screens call, by error code
 * (`better-auth` 1.7 `BASE_ERROR_CODES` and `ADMIN_ERROR_CODES`). Most are checked by the app
 * first, so they show up when two actions cross or a role changes mid-session.
 */
const REFUSALS_BY_CODE = new Map<string, () => AppError>([
  ["USER_ALREADY_EXISTS", () => conflictError(EMAIL_TAKEN_MESSAGE)],
  ["USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL", () => conflictError(EMAIL_TAKEN_MESSAGE)],
  [
    "INVALID_EMAIL",
    () => validationError("E-mail inválido. Confira se está no formato nome@exemplo.com."),
  ],
  [
    "USER_NOT_FOUND",
    () =>
      notFoundError("Esta conta não existe mais. Atualize a página e confira a lista de clientes."),
  ],
  ["YOU_CANNOT_BAN_YOURSELF", () => forbiddenError("Você não pode bloquear a sua própria conta.")],
  ["YOU_ARE_NOT_ALLOWED_TO_UPDATE_USERS", () => forbiddenError(NO_PERMISSION_MESSAGE)],
  ["YOU_ARE_NOT_ALLOWED_TO_SET_USERS_EMAIL", () => forbiddenError(NO_PERMISSION_MESSAGE)],
  ["YOU_ARE_NOT_ALLOWED_TO_CHANGE_USERS_ROLE", () => forbiddenError(NO_PERMISSION_MESSAGE)],
  ["YOU_ARE_NOT_ALLOWED_TO_BAN_USERS", () => forbiddenError(NO_PERMISSION_MESSAGE)],
  ["YOU_ARE_NOT_ALLOWED_TO_REVOKE_USERS_SESSIONS", () => forbiddenError(NO_PERMISSION_MESSAGE)],
  ["YOU_ARE_NOT_ALLOWED_TO_SET_NON_EXISTENT_VALUE", () => validationError(INVALID_ROLE_MESSAGE)],
  ["INVALID_ROLE_TYPE", () => validationError(INVALID_ROLE_MESSAGE)],
]);

/** The Portuguese refusal for a known Better Auth error, or null for anything else. */
export function authRefusalOf(error: unknown): AppError | null {
  if (error instanceof APIError) {
    const code = error.body?.code;
    return code === undefined ? null : (REFUSALS_BY_CODE.get(code)?.() ?? null);
  }
  return null;
}
