import {
  findLinkedOwner,
  findPartnerAccount,
  recordTermsAcceptance,
  savePublishAuthorization,
} from "@sellbridge/database/repositories";
import { TERMS_VERSION } from "@sellbridge/shared/terms";
import { database } from "@/lib/server/database";
import { ApiProblemError } from "@/features/public-api/problem";

/** The terms acceptance and one-time publish authorization she gave on the Loja Pronta screen. */
export interface StudentConsents {
  subject: string;
  termsVersion: string;
  publishAuthorization: {
    text: string;
    textVersion: string;
    acceptedAt: Date;
    ip: string;
    userAgent: string;
  };
  developerApiKeyId: string;
}

export function subjectNotFound(): ApiProblemError {
  return new ApiProblemError({
    status: 404,
    code: "subject_not_found",
    detail: "Não há conta do SellBridge para esta aluna. Chame POST /accounts primeiro.",
  });
}

export function accountNeedsSupport(): ApiProblemError {
  return new ApiProblemError({
    status: 409,
    code: "account_needs_support",
    detail: "A conta desta aluna está com o suporte do SellBridge.",
  });
}

/** The linked owner of a subject, refusing a subject with no account or one with support. */
export async function requireLinkedStudent(subject: string) {
  const account = await findPartnerAccount(database, subject);
  if (account === null) {
    throw subjectNotFound();
  }
  if (account.outcome === "needs_support") {
    throw accountNeedsSupport();
  }
  const owner = await findLinkedOwner(database, subject);
  if (owner === null) {
    throw subjectNotFound();
  }
  return owner;
}

/**
 * Records the SellBridge terms acceptance and the publish authorization; both repeats are no-ops.
 *
 * @throws {ApiProblemError} `subject_not_found`, `account_needs_support`, or
 *   `terms_version_outdated` (with `currentVersion`) when the terms changed.
 */
export async function recordStudentConsents(
  consents: StudentConsents,
): Promise<{ termsVersion: string; publishAuthorizedAt: Date }> {
  const owner = await requireLinkedStudent(consents.subject);
  if (consents.termsVersion !== TERMS_VERSION) {
    throw new ApiProblemError({
      status: 422,
      code: "terms_version_outdated",
      detail: "Os termos do SellBridge mudaram. Mostre a versão atual e peça o aceite de novo.",
      extensions: { currentVersion: TERMS_VERSION },
    });
  }
  const publishAuthorizedAt = await database.transaction(async (transaction) => {
    await recordTermsAcceptance(transaction, owner.userId, consents.termsVersion);
    return savePublishAuthorization(transaction, {
      organizationId: owner.organizationId,
      subject: consents.subject,
      ...consents.publishAuthorization,
      developerApiKeyId: consents.developerApiKeyId,
    });
  });
  return { termsVersion: consents.termsVersion, publishAuthorizedAt };
}
