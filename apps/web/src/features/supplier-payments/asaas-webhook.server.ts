import {
  findPaymentAccountsByProviderAccount,
  findSupplierPaymentAccount,
  type SupplierPaymentAccount,
} from "@sellbridge/database/repositories";
import {
  ASAAS_WEBHOOK_TOKEN_HEADER,
  closeAsaasChargesBesidePaid,
  isValidAsaasWebhookToken,
  ownAccountWebhookToken,
  readAsaasWebhookEvent,
  refreshAsaasReview,
  syncAsaasCharge,
  type AsaasContext,
  type AsaasWebhookEvent,
} from "@sellbridge/payments/asaas";
import { parseJsonText, readTextWithin } from "@sellbridge/shared/http-body";
import { logger } from "@sellbridge/shared/logger";
import { z } from "zod";
import { database } from "@/lib/server/database";
import { asaasContext } from "./asaas.server";
import { OWN_ACCOUNT_NOTICE_PARAMETER } from "./asaas-own-account.server";

const MAX_BODY_BYTES = 64 * 1024;

function reply(status: number, body: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/**
 * Records the charge a notice names. One that took the money leaves no other open charge on its
 * parcel, so the reseller cannot pay it twice.
 */
async function syncNoticeCharge(
  context: AsaasContext,
  account: SupplierPaymentAccount,
  event: Extract<AsaasWebhookEvent, { kind: "payment" }>,
): Promise<void> {
  const result = await syncAsaasCharge(context, { account, chargeId: event.paymentId });
  if (result.kind === "ignored") {
    logger.info("asaas.notice_ignored", { eventId: event.eventId, reason: result.reason });
    return;
  }
  if (result.charge.moneyTaken) {
    await closeAsaasChargesBesidePaid(context, { account, payment: result.payment });
  }
}

async function handleEvent(context: AsaasContext, event: AsaasWebhookEvent): Promise<void> {
  if (event.kind === "ignored") {
    return;
  }
  if (event.accountId === null) {
    logger.warn("asaas.notice_without_account", { eventId: event.eventId });
    return;
  }
  const accounts = await findPaymentAccountsByProviderAccount(database, {
    provider: "asaas",
    providerAccountId: event.accountId,
  });
  for (const account of accounts) {
    if (event.kind === "account_status") {
      await refreshAsaasReview(context, account);
      continue;
    }
    await syncNoticeCharge(context, account, event);
  }
}

/**
 * Who sent the notice: one of the subaccounts SellBridge opened, or a supplier's own Asaas
 * account, named in the address SellBridge gave it. Null when that name is not a supplier id.
 */
type NoticeSender = { kind: "subaccount" } | { kind: "own_account"; supplierId: string };

function noticeSender(request: Request): NoticeSender | null {
  const named = new URL(request.url).searchParams.get(OWN_ACCOUNT_NOTICE_PARAMETER);
  if (named === null) {
    return { kind: "subaccount" };
  }
  const supplierId = z.uuid().safeParse(named);
  return supplierId.success ? { kind: "own_account", supplierId: supplierId.data } : null;
}

function expectedToken(context: AsaasContext, sender: NoticeSender): string {
  if (sender.kind === "subaccount") {
    return context.settings.webhookToken;
  }
  return ownAccountWebhookToken(context, sender.supplierId);
}

/** A payment notice from a supplier's own account, read back with that supplier's key. */
async function handleOwnAccountEvent(
  context: AsaasContext,
  supplierId: string,
  event: AsaasWebhookEvent,
): Promise<void> {
  if (event.kind !== "payment") {
    return;
  }
  const account = await findSupplierPaymentAccount(database, { supplierId, provider: "asaas" });
  if (account === null || !account.ownAccount) {
    logger.info("asaas.notice_without_own_account", { eventId: event.eventId, supplierId });
    return;
  }
  await syncNoticeCharge(context, account, event);
}

/**
 * POST /api/webhooks/asaas: a notice from one of the suppliers' Asaas accounts, a subaccount or
 * the supplier's own account (`?fornecedor=<id>`, with that supplier's token). Its token is
 * checked first; the charge or the account is then read back from Asaas (the notice only names
 * it). Every accepted notice answers 200, even when Asaas could not be read back: Asaas pauses a
 * webhook after 15 failures in a row, and the reconciliation job reads every open payment anyway
 * (and removes, each hour, the open charges left beside a recently paid one).
 */
export async function handleAsaasWebhook(request: Request): Promise<Response> {
  const context = asaasContext();
  if (context === null) {
    return reply(404, { error: "pagamento protegido pelo Asaas desligado" });
  }
  const sender = noticeSender(request);
  const token = request.headers.get(ASAAS_WEBHOOK_TOKEN_HEADER);
  if (sender === null || !isValidAsaasWebhookToken(token, expectedToken(context, sender))) {
    logger.warn("asaas.notice_unauthorized", {});
    return reply(401, { error: "token inválido" });
  }
  const text = await readTextWithin(request, MAX_BODY_BYTES);
  const event = text === null ? null : readAsaasWebhookEvent(parseJsonText(text));
  if (event === null) {
    logger.warn("asaas.notice_unreadable", {});
    return reply(200, { status: "ignorado" });
  }
  try {
    await (sender.kind === "own_account"
      ? handleOwnAccountEvent(context, sender.supplierId, event)
      : handleEvent(context, event));
  } catch (error) {
    logger.warn("asaas.notice_deferred", { eventId: event.eventId, error });
  }
  return reply(200, { status: "recebido" });
}
