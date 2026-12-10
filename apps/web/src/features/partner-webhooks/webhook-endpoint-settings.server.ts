import { randomBytes } from "node:crypto";
import {
  deletePartnerWebhookEndpoint,
  findPartnerWebhookEndpoint,
  savePartnerWebhookEndpoint,
} from "@sellbridge/database/repositories";
import { ApiProblemError } from "@/features/public-api/problem";
import { database } from "@/lib/server/database";
import { tokenCipher } from "@/lib/server/marketplaces";
import { isAllowedPartnerAddress } from "./partner-origin.server";

const SECRET_BYTES = 32;
const SECRET_PREFIX = "whsec_";

export function newPartnerWebhookSecret(): string {
  return `${SECRET_PREFIX}${randomBytes(SECRET_BYTES).toString("base64url")}`;
}

export interface SavedPartnerWebhookEndpoint {
  url: string;
  /** Only on creation or rotation; never readable again. */
  secret: string | null;
  createdAt: Date;
}

/**
 * Creates or changes the key's partner webhook address. A secret is generated on creation and
 * on `rotate`, and returned only then; it is stored encrypted.
 *
 * @throws {ApiProblemError} `return_url_not_allowed` when the address is not on the Loja Pronta
 *   origin the bridge allows.
 */
export async function savePartnerWebhookSettings(input: {
  developerApiKeyId: string;
  url: string;
  rotate: boolean;
  now: Date;
}): Promise<SavedPartnerWebhookEndpoint> {
  if (!isAllowedPartnerAddress(input.url)) {
    throw new ApiProblemError({
      status: 422,
      code: "return_url_not_allowed",
      detail: "Use um endereço no domínio da Loja Pronta liberado na ponte.",
    });
  }
  const existing = await findPartnerWebhookEndpoint(database, input.developerApiKeyId);
  const secret = existing === null || input.rotate ? newPartnerWebhookSecret() : null;
  const saved = await savePartnerWebhookEndpoint(database, {
    developerApiKeyId: input.developerApiKeyId,
    url: input.url,
    secretEnc: secret === null ? null : tokenCipher.encrypt(secret),
    now: input.now,
  });
  return { url: saved.url, secret, createdAt: saved.createdAt };
}

/** Turns the key's partner deliveries off; true when there was an address to remove. */
export async function removePartnerWebhookSettings(developerApiKeyId: string): Promise<boolean> {
  return deletePartnerWebhookEndpoint(database, developerApiKeyId);
}
