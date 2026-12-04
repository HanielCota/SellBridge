import {
  findShipmentInvoiceFiles,
  type DueNotificationDelivery,
  type ShipmentInvoiceFiles,
} from "@sellbridge/database/repositories";
import type { Database } from "@sellbridge/database";
import { isRetryableError } from "@sellbridge/marketplaces";
import { logger } from "@sellbridge/shared/logger";
import type { EmailAttachment } from "@sellbridge/shared/mailer";
import { NOTIFICATION_MAX_ATTEMPTS } from "@sellbridge/shared/notification-content";
import {
  INVOICE_FILE_FORMATS,
  INVOICE_FILE_KINDS,
  invoiceFileName,
  type InvoiceFileKind,
} from "@sellbridge/shared/supplier-invoice";
import { supplierBlingClient, type ErpBlingDependencies } from "../processors/erp-bling-client.ts";
import type { EmailAttachmentsFor } from "./notification-channels.ts";

export interface InvoiceAttachmentDependencies {
  readonly database: Database;
  /** Reads one of the note's files from the supplier's ERP. */
  readonly readFile: (files: ShipmentInvoiceFiles, kind: InvoiceFileKind) => Promise<Uint8Array>;
  /** Tests only: how long the files may take; defaults to READ_TIME_LIMIT_IN_MS. */
  readonly readTimeLimitInMs?: number;
}

/**
 * Well inside the delivery's 2-minute lease (with the mailer's 10 s): a read that outlives the
 * lease lets the next run claim the delivery again and send the e-mail a second time.
 */
const READ_TIME_LIMIT_IN_MS = 60_000;

class InvoiceFilesTimeoutError extends Error {
  constructor(timeLimitInMs: number) {
    super(`The NF-e files took longer than ${timeLimitInMs} ms to read`);
    this.name = "InvoiceFilesTimeoutError";
  }
}

/** Rejects when the read outlives the limit; the read itself is left to finish unseen. */
async function withinTimeLimit<Result>(
  work: Promise<Result>,
  timeLimitInMs: number,
): Promise<Result> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new InvoiceFilesTimeoutError(timeLimitInMs)), timeLimitInMs);
  });
  try {
    return await Promise.race([work, expired]);
  } finally {
    clearTimeout(timer);
  }
}

/** A retry may still bring the files; the last attempt goes out without them. */
function worthRetrying(delivery: DueNotificationDelivery, error: unknown): boolean {
  return isRetryableError(error) && delivery.attempts + 1 < NOTIFICATION_MAX_ATTEMPTS;
}

/**
 * The XML and DANFE of the parcel the e-mail is about, read from the supplier's Bling when the
 * e-mail goes out. Without them the e-mail still goes: its text points to the order page, which
 * keeps both files.
 */
export function createInvoiceAttachments(
  dependencies: InvoiceAttachmentDependencies,
): EmailAttachmentsFor {
  return async function invoiceAttachments(delivery) {
    const shipmentId = delivery.content.invoiceShipmentId;
    if (shipmentId === undefined) {
      return [];
    }
    const files = await findShipmentInvoiceFiles(dependencies.database, shipmentId);
    if (files === null) {
      return [];
    }
    const readingFiles = Promise.all(
      INVOICE_FILE_KINDS.map(async (kind): Promise<EmailAttachment> => ({
        filename: invoiceFileName(files, kind),
        content: await dependencies.readFile(files, kind),
      })),
    );
    try {
      return await withinTimeLimit(
        readingFiles,
        dependencies.readTimeLimitInMs ?? READ_TIME_LIMIT_IN_MS,
      );
    } catch (error) {
      if (worthRetrying(delivery, error)) {
        throw error;
      }
      logger.warn("notification.invoice_files_left_out", {
        deliveryId: delivery.id,
        shipmentId,
        error,
      });
      return [];
    }
  };
}

/** Reads the files from the supplier's Bling; without the app keys there is nothing to read. */
export function blingInvoiceFileReader(
  dependencies: ErpBlingDependencies,
): InvoiceAttachmentDependencies["readFile"] {
  return async function readFile(files, kind) {
    const credentials = dependencies.blingCredentials;
    if (credentials === null) {
      throw new Error("Bling app keys are not set: the NF-e files cannot be read");
    }
    const client = supplierBlingClient(
      { ...dependencies, blingCredentials: credentials },
      files.supplierId,
    );
    return client.getInvoiceDocument(files.accessKey, INVOICE_FILE_FORMATS[kind]);
  };
}
