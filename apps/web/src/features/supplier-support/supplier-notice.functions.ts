import {
  createSupplierOpenedConversation,
  findLastSupplierOpenedAt,
  listSupplierStoresWithResellers,
  type StoreOfSupplier,
  withSupplierNoticeLock,
} from "@sellbridge/database/repositories";
import { forbiddenError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { supplierNoticeSchema } from "@sellbridge/shared/schemas";
import { planResellerConversation } from "@sellbridge/shared/supplier-conversation-topics";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { database } from "@/lib/server/database";
import { accountMiddleware } from "@/lib/server/middleware";
import { parseConversationForm } from "./conversation-contact.server";
import { conversationViewerOf } from "./conversation-viewer.server";
import {
  assertSupplierNoticeAllowed,
  assertSupplierNoticeSize,
  oneStorePerReseller,
  SUPPLIER_NOTICE_SUBJECT,
} from "./supplier-notice";

/** Reseller names shown before sending, so the supplier sees who gets it. */
const PREVIEW_NAMES = 5;
/** Conversations opened at once: quick for the supplier, few enough for the pool. */
const SEND_BATCH_SIZE = 10;
/** A notice the topic list files under "Outro". */
const NOTICE_TOPIC = "other";

/** Read raw: the contact check audits a refused text, so the schema runs after it. */
const rawNoticeSchema = z.object({ body: z.string().max(20_000) });

interface SupplierContext {
  tenantId: string;
  userId: string;
  profileKind: "seller" | "supplier";
  impersonatedBy: string | null;
}

async function requireSupplierOf(context: SupplierContext): Promise<string> {
  const viewer = await conversationViewerOf(context);
  if (viewer.side !== "supplier") {
    throw forbiddenError(
      "O aviso para as lojas é do fornecedor. Fale com um fornecedor em Suporte.",
    );
  }
  return viewer.supplierId;
}

async function noticeStoresOf(supplierId: string): Promise<StoreOfSupplier[]> {
  return oneStorePerReseller(await listSupplierStoresWithResellers(database, supplierId));
}

/** How many resellers a notice reaches now, and the first few names. */
export const previewSupplierNotice = createServerFn({ method: "GET" })
  .middleware([accountMiddleware])
  .handler(async ({ context }) => {
    const stores = await noticeStoresOf(await requireSupplierOf(context));
    return {
      count: stores.length,
      names: stores.slice(0, PREVIEW_NAMES).map((store) => store.resellerName),
    };
  });

async function openNotices(input: {
  stores: readonly StoreOfSupplier[];
  supplierId: string;
  authorId: string;
  body: string;
}): Promise<number> {
  const plan = planResellerConversation({ topicId: NOTICE_TOPIC, description: input.body });
  const now = new Date();
  let sent = 0;
  for (let start = 0; start < input.stores.length; start += SEND_BATCH_SIZE) {
    const batch = input.stores.slice(start, start + SEND_BATCH_SIZE);
    await Promise.all(
      batch.map(async (store) =>
        createSupplierOpenedConversation(database, {
          store: { tenantId: store.tenantId, storeConnectionId: store.storeConnectionId },
          supplierId: input.supplierId,
          authorId: input.authorId,
          message: {
            topic: NOTICE_TOPIC,
            category: plan.category,
            subject: SUPPLIER_NOTICE_SUBJECT,
            body: input.body,
            attachments: [],
          },
          now,
        }),
      ),
    );
    sent += batch.length;
  }
  return sent;
}

/**
 * The same message to every reseller selling the supplier's products: one conversation each,
 * in their bell, without e-mail. Contacts are refused like any conversation.
 */
export const sendSupplierNotice = createServerFn({ method: "POST" })
  .middleware([accountMiddleware])
  .validator(rawNoticeSchema)
  .handler(async ({ data, context }) => {
    const supplierId = await requireSupplierOf(context);
    const { body } = await parseConversationForm(supplierNoticeSchema, data, {
      side: "supplier",
      tenantId: context.tenantId,
      userId: context.userId,
      impersonatedBy: context.impersonatedBy,
    });
    const sent = await withSupplierNoticeLock(database, context.userId, async () => {
      const lastOpenedAt = await findLastSupplierOpenedAt(database, {
        supplierId,
        authorId: context.userId,
      });
      assertSupplierNoticeAllowed(lastOpenedAt, new Date());
      const stores = await noticeStoresOf(supplierId);
      assertSupplierNoticeSize(stores.length);
      return openNotices({ stores, supplierId, authorId: context.userId, body });
    });
    logger.info("supplier_support.notice_sent", { supplierId, sent });
    return { sent };
  });
