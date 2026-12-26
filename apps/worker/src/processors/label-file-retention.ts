import type { Database } from "@sellbridge/database";
import { deleteFinishedLabelFiles } from "@sellbridge/database/repositories";
import { logger } from "@sellbridge/shared/logger";

export interface LabelFileRetentionDependencies {
  readonly database: Database;
  readonly now?: () => Date;
}

/** Hourly: the resellers' label files carry the buyer's address and go once nobody needs them. */
export function createLabelFileRetentionProcessor(dependencies: LabelFileRetentionDependencies) {
  return async function processLabelFileRetention(): Promise<{ deleted: number }> {
    const now = dependencies.now?.() ?? new Date();
    const deleted = await deleteFinishedLabelFiles(dependencies.database, now);
    if (deleted > 0) {
      logger.info("reseller_label.files_deleted", { deleted });
    }
    return { deleted };
  };
}
