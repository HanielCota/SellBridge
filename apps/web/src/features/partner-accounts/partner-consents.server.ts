import {
  findLinkedOwner,
  findPartnerAccount,
  findPartnerAccountKeyOwner,
  recordTermsAcceptance,
  savePublishAuthorization,
} from "@sellbridge/database/repositories";
import { TERMS_VERSION } from "@sellbridge/shared/terms";
import { database } from "@/lib/server/database";
import { ApiProblemError } from "@/features/public-api/problem";

/** The developer key calling a partner endpoint: only its owner matters, so a new key keeps working. */
export interface PartnerCaller {
  createdByUserId: string;
}

/** The terms acceptance and one-time publish authorization she gave on the Loja Pronta screen. */
export interface StudentConsents {
  subject: string;
  caller: PartnerCaller;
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

export function ownerConfirmationRequired(): ApiProblemError {
  return new ApiProblemError({
    status: 409,
    code: "owner_confirmation_required",
    detail:
      "Esta conta do SellBridge já existia. A dona precisa entrar no SellBridge uma vez, pelo botão da Loja Pronta, para confirmar.",
  });
}

export function accountNeedsSupport(): ApiProblemError {
  return new ApiProblemError({
    status: 409,
    code: "account_needs_support",
    detail: "A conta desta aluna está com o suporte do SellBridge.",
  });
}

/**
 * Refuses a subject that another developer's key decided, as if it did not exist. A subject with
 * no partner decision (linked by the manual claim, or not created yet) passes.
 *
 * @throws {ApiProblemError} `subject_not_found` when the subject belongs to another key owner.
 */
export async function requirePartnerSubject(subject: string, caller: PartnerCaller): Promise<void> {
  const decided = await findPartnerAccountKeyOwner(database, subject);
  if (decided === null) {
    return;
  }
  if (decided.keyOwnerUserId !== caller.createdByUserId) {
    throw subjectNotFound();
  }
}

/**
 * The linked owner of a subject, refusing a subject with no account, one with support, one of
 * another key owner, or one whose owner has not confirmed the link yet.
 *
 * @throws {ApiProblemError} `subject_not_found`, `account_needs_support` or
 *   `owner_confirmation_required`.
 */
export async function requireLinkedStudent(subject: string, caller: PartnerCaller) {
  await requirePartnerSubject(subject, caller);
  const account = await findPartnerAccount(database, subject);
  if (account === null) {
    throw subjectNotFound();
  }
  if (account.outcome === "needs_support") {
    throw accountNeedsSupport();
  }
  if (!account.ownerConfirmed) {
    throw ownerConfirmationRequired();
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
  const owner = await requireLinkedStudent(consents.subject, consents.caller);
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
