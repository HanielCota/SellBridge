import {
  findConnectedShopeeStore,
  findLatestAcceptedTermsVersion,
  findLinkedOwner,
  findPartnerAccount,
  findPublishAuthorizedAt,
  type PartnerAccount,
} from "@sellbridge/database/repositories";
import { database } from "@/lib/server/database";
import {
  type PartnerCaller,
  requirePartnerSubject,
  subjectNotFound,
} from "./partner-consents.server";

/** The public address of a Shopee Brasil shop. */
export function shopeeShopUrl(shopId: string): string {
  return `https://shopee.com.br/shop/${encodeURIComponent(shopId)}`;
}

export interface PartnerAccountStatus extends Omit<PartnerAccount, "supportTicketId"> {
  termsVersion: string | null;
  publishAuthorizedAt: Date | null;
  shopeeStore: { storeId: string; shopId: string; shopUrl: string } | null;
}

/**
 * Where a student stands, for Loja Pronta to recover after a missed event.
 *
 * @throws {ApiProblemError} `subject_not_found` when no account was decided for the subject, or
 *   another developer's key decided it.
 */
export async function readPartnerAccountStatus(
  subject: string,
  caller: PartnerCaller,
): Promise<PartnerAccountStatus> {
  await requirePartnerSubject(subject, caller);
  const account = await findPartnerAccount(database, subject);
  if (account === null) {
    throw subjectNotFound();
  }
  const owner = account.ownerConfirmed ? await findLinkedOwner(database, subject) : null;
  if (owner === null) {
    return {
      outcome: account.outcome,
      ownerConfirmed: account.ownerConfirmed,
      organizationId: account.ownerConfirmed ? account.organizationId : null,
      termsVersion: null,
      publishAuthorizedAt: null,
      shopeeStore: null,
    };
  }
  const [termsVersion, publishAuthorizedAt, store] = await Promise.all([
    findLatestAcceptedTermsVersion(database, owner.userId),
    findPublishAuthorizedAt(database, owner.organizationId),
    findConnectedShopeeStore(database, owner.organizationId),
  ]);
  return {
    outcome: account.outcome,
    ownerConfirmed: true,
    organizationId: owner.organizationId,
    termsVersion,
    publishAuthorizedAt,
    shopeeStore: store === null ? null : { ...store, shopUrl: shopeeShopUrl(store.shopId) },
  };
}
