import {
  type ParcelLabelOwner,
  putParcelLabel,
  readParcelLabels,
  recordLabelsPrinted,
  type ResellerLabelUpload,
} from "@sellbridge/database/repositories";
import { validationError } from "@sellbridge/shared/errors";
import { createFileCipher } from "@sellbridge/shared/file-cipher";
import { logger } from "@sellbridge/shared/logger";
import { resellerLabelFormat } from "@sellbridge/shared/reseller-label-file";
import type { LabelFormat } from "@sellbridge/shared/schemas";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { assertUploadAllowed, resellerLabelUploads } from "@/lib/server/upload-rate-limit";
import { keepLabelRecord } from "./label-records.server";

const labelCipher = createFileCipher(environment.TOKEN_ENCRYPTION_KEY);

/** A reseller's label ready to print. */
export interface OpenedResellerLabel {
  readonly shipmentId: string;
  readonly orderId: string;
  readonly externalOrderId: string;
  readonly format: LabelFormat;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

/**
 * Checks the label file a reseller sends, by its content, and prepares it to be stored encrypted.
 *
 * @throws {AppError} VALIDATION when it is not a printable label within the size limit;
 * RATE_LIMITED when the account sent too many files in a short time.
 */
export function resellerLabelUpload(tenantId: string, contentBase64: string): ResellerLabelUpload {
  assertUploadAllowed(resellerLabelUploads, tenantId);
  const bytes = Buffer.from(contentBase64, "base64");
  if (bytes.length === 0) {
    throw validationError("O arquivo da etiqueta está vazio. Baixe a etiqueta de novo e envie.");
  }
  return {
    format: resellerLabelFormat(bytes),
    sizeBytes: bytes.length,
    seal: (shipmentId) => labelCipher.encrypt(bytes, shipmentId),
  };
}

/** Adds or changes the label of a parcel that has not left. Logs carry ids only. */
export async function changeResellerLabel(
  tenantId: string,
  input: { orderId: string; shipmentId: string; labelBase64: string },
): Promise<{ replaced: boolean }> {
  const { orderId, shipmentId, labelBase64 } = input;
  const upload = resellerLabelUpload(tenantId, labelBase64);
  const result = await putParcelLabel(database, { tenantId, orderId, shipmentId, upload });
  logger.info("fulfillment.reseller_label_saved", {
    orderId,
    shipmentId,
    format: upload.format,
    replaced: result.replaced,
  });
  return result;
}

/** The owner's label files, opened; a parcel without one, or of someone else, is left out. */
export async function openResellerLabels(
  owner: ParcelLabelOwner,
  shipmentIds: readonly string[],
): Promise<OpenedResellerLabel[]> {
  const files = await readParcelLabels(database, owner, shipmentIds);
  return files.map(({ contentEnc, ...file }) => ({
    ...file,
    bytes: new Uint8Array(labelCipher.decrypt(contentEnc, file.shipmentId)),
  }));
}

/** The supplier printed these files; a failed record never takes the label away from them. */
export async function recordResellerLabelsPrinted(
  labels: readonly OpenedResellerLabel[],
): Promise<void> {
  await keepLabelRecord(
    async () =>
      await recordLabelsPrinted(
        database,
        labels.map(({ orderId, shipmentId }) => ({ orderId, supplierShipmentId: shipmentId })),
      ),
  );
}
