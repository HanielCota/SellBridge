import {
  linkLojaProntaPurchase,
  recordPartnerAccount,
  saveBillingHolder,
} from "@sellbridge/database/repositories";
import type { DatabaseExecutor } from "@sellbridge/database/client";
import { hasErrorCode } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { database } from "@/lib/server/database";
import { ApiProblemError } from "@/features/public-api/problem";
import type { PartnerAccountDecision, StudentHolder } from "./link-partner-account.server";
import { enqueuePartnerAccountEvent } from "./partner-events.server";

/**
 * Saves the name and CPF from the purchase as the new account's holder, so the "Seus dados" step
 * is done. A CPF another account already holds stays with that account, as in the onboarding
 * step: the new account is kept and the student fills the step herself.
 */
async function saveStudentHolder(
  transaction: DatabaseExecutor,
  organizationId: string,
  holder: StudentHolder,
) {
  try {
    await transaction.transaction(async (savepoint) => {
      await saveBillingHolder(savepoint, organizationId, holder);
    });
  } catch (error) {
    if (!hasErrorCode(error, "CONFLICT")) {
      throw error;
    }
    logger.warn("partner_accounts.holder_cpf_in_use", { organizationId });
  }
}

/**
 * Links, stores the decision, saves the holder of a created account and enqueues the event, all
 * in one transaction.
 */
export async function saveDecision(decision: PartnerAccountDecision) {
  return database.transaction(async (transaction) => {
    if (decision.link !== null) {
      const linked = await linkLojaProntaPurchase(transaction, {
        subject: decision.subject,
        userId: decision.link.userId,
        tenantId: decision.link.organizationId,
      });
      if (!linked) {
        throw new ApiProblemError({
          status: 409,
          code: "subject_conflict",
          detail: "Esta conta do SellBridge já está ligada a outra compra da Loja Pronta.",
        });
      }
      if (decision.holder !== null) {
        await saveStudentHolder(transaction, decision.link.organizationId, decision.holder);
      }
    }
    const saved = await recordPartnerAccount(transaction, {
      subject: decision.subject,
      ...decision.account,
      supportReason: decision.supportReason,
      developerApiKeyId: decision.developerApiKeyId,
    });
    await enqueuePartnerAccountEvent(transaction, decision.event);
    return saved;
  });
}
