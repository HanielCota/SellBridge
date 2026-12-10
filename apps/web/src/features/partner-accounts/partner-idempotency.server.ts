import { createHash } from "node:crypto";
import { claimPartnerIdempotencyKey } from "@sellbridge/database/repositories";
import { database } from "@/lib/server/database";
import { ApiProblemError } from "@/features/public-api/problem";

const MAX_IDEMPOTENCY_KEY_LENGTH = 128;

/**
 * Checks an optional partner Idempotency-Key (1 to 128 characters): the same key with another
 * request in the last 7 days is refused. A repeat of the same request goes on, since the
 * partner operations answer a repeat the same way.
 *
 * @param scope - What makes two requests the same besides the body, e.g. the path subject.
 * @throws {ApiProblemError} `validation_failed` for a key that is too long, and
 *   `idempotency_conflict` for a key reused with another request.
 */
export async function guardPartnerIdempotencyKey(input: {
  developerApiKeyId: string;
  idempotencyKey: string | null;
  operation: string;
  scope: string;
  rawBody: string;
  now: Date;
}): Promise<void> {
  if (input.idempotencyKey === null || input.idempotencyKey === "") {
    return;
  }
  if (input.idempotencyKey.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw new ApiProblemError({
      status: 400,
      code: "validation_failed",
      detail: "Envie no cabeçalho Idempotency-Key um valor de 1 a 128 caracteres.",
    });
  }
  const fingerprint = createHash("sha256")
    .update(input.scope)
    .update("\n")
    .update(input.rawBody)
    .digest("hex");
  const claimed = await claimPartnerIdempotencyKey(database, {
    developerApiKeyId: input.developerApiKeyId,
    idempotencyKey: input.idempotencyKey,
    operation: input.operation,
    fingerprint,
    now: input.now,
  });
  if (!claimed) {
    throw new ApiProblemError({
      status: 409,
      code: "idempotency_conflict",
      detail: "Esta Idempotency-Key já foi usada com outro pedido. Gere uma chave nova.",
    });
  }
}
