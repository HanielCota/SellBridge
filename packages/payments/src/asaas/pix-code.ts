import type { SupplierPaymentAccount } from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";
import { withAsaasAccount } from "./account-access.ts";
import type { AsaasAccountClient } from "./client.ts";
import type { AsaasContext } from "./context.ts";
import { isAsaasError } from "./http.ts";
import type { AsaasPixQrCode } from "./schemas.ts";

export interface AsaasPixCode {
  /** PNG of the QR code, in base64 without the `data:` prefix. */
  readonly qrCodePngBase64: string;
  /** The "copia e cola" code. */
  readonly copyCode: string;
  /** The last moment the code can be paid; null when Asaas gave neither date. */
  readonly validUntil: Date | null;
}

// Brasília has had no daylight saving time since 2019, so its offset is fixed.
const BRASILIA_OFFSET = "-03:00";
const LOCAL_DATE_TIME = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ZONED_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

function validDate(text: string): Date | null {
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Asaas's date-time, in Brasília time unless it says otherwise; null for anything else. */
export function asaasDateTime(text: string | null | undefined): Date | null {
  if (text === null || text === undefined) {
    return null;
  }
  const local = LOCAL_DATE_TIME.exec(text.trim());
  if (local !== null) {
    return validDate(`${local[1]}T${local[2]}${BRASILIA_OFFSET}`);
  }
  return ZONED_DATE_TIME.test(text.trim()) ? validDate(text.trim()) : null;
}

/** The end of a due date (`YYYY-MM-DD`) in Brasília; null for anything else. */
export function endOfDueDate(dueDate: string | null): Date | null {
  if (dueDate === null || !ISO_DATE.test(dueDate)) {
    return null;
  }
  return validDate(`${dueDate}T23:59:59${BRASILIA_OFFSET}`);
}

/**
 * Until when the reseller can pay: the earlier of the code's own expiry (same day for an account
 * still without a Pix key) and the charge's due date, after which SellBridge opens a new charge.
 */
export function pixValidUntil(expirationDate: string | null | undefined, dueDate: string | null) {
  const candidates = [asaasDateTime(expirationDate), endOfDueDate(dueDate)].filter(
    (date): date is Date => date !== null,
  );
  if (candidates.length === 0) {
    return null;
  }
  return new Date(Math.min(...candidates.map((date) => date.getTime())));
}

/** Asaas refuses a QR code to an account without a Pix key, with this reason. */
export function isMissingPixKey(error: unknown): boolean {
  return (
    isAsaasError(error) &&
    error.status === 400 &&
    error.issues.some((issue) => issue.toLowerCase().includes("chave pix"))
  );
}

async function qrCodeWithKey(
  client: AsaasAccountClient,
  input: { accountId: string; chargeId: string },
): Promise<AsaasPixQrCode> {
  try {
    return await client.getPixQrCode(input.chargeId);
  } catch (error) {
    if (!isMissingPixKey(error)) {
      throw error;
    }
    logger.info("asaas.pix_key_created", { supplierPaymentAccountId: input.accountId });
    await client.createRandomPixKey();
    return client.getPixQrCode(input.chargeId);
  }
}

/**
 * The QR code and "copia e cola" code of a Pix charge in the supplier's account, so the reseller
 * pays inside SellBridge. An account without a Pix key gets a random one first, once.
 *
 * @throws {AsaasError} When Asaas refuses or cannot be reached.
 * @throws {AsaasAccountUnavailableError} When the account's key is unusable.
 */
export async function readAsaasPixCode(
  context: AsaasContext,
  input: { account: SupplierPaymentAccount; chargeId: string; dueDate: string | null },
): Promise<AsaasPixCode> {
  return withAsaasAccount(context, input.account, async (client) => {
    const code = await qrCodeWithKey(client, {
      accountId: input.account.id,
      chargeId: input.chargeId,
    });
    return {
      qrCodePngBase64: code.encodedImage,
      copyCode: code.payload,
      validUntil: pixValidUntil(code.expirationDate, input.dueDate),
    };
  });
}
