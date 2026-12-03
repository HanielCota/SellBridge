import {
  addTicketMessage,
  createSupplierOpenedConversation,
  createTicket,
  findConversationForViewer,
  linkTicketOrder,
  queueSupplierConversationNotice,
  requireConversationOrder,
  requireConversationStore,
  requireSupplierConversationStore,
  type ConversationViewer,
} from "@sellbridge/database/repositories";
import { forbiddenError, notFoundError } from "@sellbridge/shared/errors";
import { logger } from "@sellbridge/shared/logger";
import { assertSellerProfile } from "@/lib/server/supplier-panel-access";
import {
  createResellerConversationSchema,
  createSupplierConversationSchema,
  replySupplierConversationSchema,
  type CreateSupplierConversationInput,
} from "@sellbridge/shared/schemas";
import {
  planResellerConversation,
  planSupplierConversation,
} from "@sellbridge/shared/supplier-conversation-topics";
import { database } from "@/lib/server/database";
import { environment } from "@/lib/server/environment";
import { assertSameOrigin, handleApi, jsonResponse } from "@/lib/server/http";
import { fileStorage } from "@/lib/server/storage";
import { assertAllowedWhileImpersonating } from "@/lib/server/impersonation-rules";
import { requireTenantRequest, type TenantSession } from "@/lib/server/tenant-session";
import {
  saveWithAttachments,
  storeAttachments,
  textField,
  validateAttachments,
} from "@/features/support/attachments.server";
import { parseId, readUploadForm } from "@/features/support/support.server";
import { parseConversationForm, type ConversationAuthor } from "./conversation-contact.server";
import { conversationViewerOf } from "./conversation-viewer.server";

function authorOf(session: TenantSession, side: ConversationAuthor["side"]): ConversationAuthor {
  return {
    side,
    tenantId: session.tenantId,
    userId: session.userId,
    impersonatedBy: session.impersonatedBy,
  };
}

/** The team learns nothing here; the other side gets its e-mail. A failure never undoes the message. */
async function notifyOtherSide(ticketId: string, recipient: "reseller" | "supplier") {
  try {
    await queueSupplierConversationNotice(database, { ticketId, recipient, at: new Date() });
  } catch (error) {
    logger.warn("supplier_support.notice_failed", { ticketId, recipient, error });
  }
}

/** The form's store, situation and order, checked against the account before any file is saved. */
async function planConversation(session: TenantSession, input: CreateSupplierConversationInput) {
  const plan = planSupplierConversation({
    topicId: input.topic,
    situationId: input.situation,
    description: input.body,
  });
  const store = await requireConversationStore(database, {
    tenantId: session.tenantId,
    storeConnectionId: input.storeConnectionId,
    supplierId: input.supplierId,
  });
  if (input.orderId !== undefined) {
    await requireConversationOrder(database, {
      tenantId: session.tenantId,
      storeConnectionId: input.storeConnectionId,
      orderId: input.orderId,
      supplierId: input.supplierId,
    });
  }
  return { plan, store };
}

async function readNewConversation(request: Request, session: TenantSession) {
  const formData = await readUploadForm(request, session.userId);
  const fields = {
    storeConnectionId: textField(formData, "storeConnectionId"),
    supplierId: textField(formData, "supplierId"),
    topic: textField(formData, "topic"),
    situation: textField(formData, "situation"),
    body: textField(formData, "body"),
    orderId: textField(formData, "orderId"),
  };
  const input = await parseConversationForm(
    createSupplierConversationSchema,
    fields,
    authorOf(session, "reseller"),
  );
  return { input, files: await validateAttachments(formData) };
}

type Created = { ticketId: string; recipient: "reseller" | "supplier" };

/** A reseller writes to the supplier of one of their stores. */
async function createAsReseller(request: Request, session: TenantSession): Promise<Created> {
  assertSellerProfile(session.profileKind);
  const { input, files } = await readNewConversation(request, session);
  const { plan, store } = await planConversation(session, input);
  const attachments = await storeAttachments(fileStorage, session.tenantId, files);
  const { ticketId } = await saveWithAttachments(fileStorage, attachments, () =>
    createTicket(database, {
      tenantId: session.tenantId,
      userId: session.userId,
      category: plan.category,
      priority: plan.priority,
      subject: plan.subject,
      body: input.body,
      attachments,
      conversation: {
        supplierId: store.supplierId,
        storeConnectionId: input.storeConnectionId,
        topic: input.topic,
      },
    }),
  );
  await linkOpeningOrder({ ticketId, tenantId: session.tenantId, orderId: input.orderId, session });
  return { ticketId, recipient: "supplier" };
}

async function linkOpeningOrder(input: {
  ticketId: string;
  tenantId: string;
  orderId: string | undefined;
  session: TenantSession;
}) {
  if (input.orderId === undefined) {
    return;
  }
  await linkTicketOrder(database, {
    ticketId: input.ticketId,
    tenantId: input.tenantId,
    orderId: input.orderId,
    actorId: input.session.userId,
  });
}

/** The supplier's form, checked against the stores that sell its products before any file is saved. */
async function planResellerConversationOf(request: Request, session: TenantSession) {
  const viewer = await conversationViewerOf(session);
  if (viewer.side !== "supplier") {
    throw forbiddenError("Só o fornecedor escreve para um revendedor por aqui.");
  }
  const formData = await readUploadForm(request, session.userId);
  const input = await parseConversationForm(
    createResellerConversationSchema,
    {
      storeConnectionId: textField(formData, "storeConnectionId"),
      topic: textField(formData, "topic"),
      body: textField(formData, "body"),
      orderId: textField(formData, "orderId"),
    },
    authorOf(session, "supplier"),
  );
  const plan = planResellerConversation({ topicId: input.topic, description: input.body });
  const store = await requireSupplierConversationStore(database, {
    supplierId: viewer.supplierId,
    storeConnectionId: input.storeConnectionId,
  });
  if (input.orderId !== undefined) {
    await requireConversationOrder(database, {
      tenantId: store.tenantId,
      storeConnectionId: input.storeConnectionId,
      orderId: input.orderId,
      supplierId: viewer.supplierId,
      writtenBySupplier: true,
    });
  }
  return {
    input,
    plan,
    store,
    supplierId: viewer.supplierId,
    files: await validateAttachments(formData),
  };
}

/** A supplier writes first to a store that sells its products: the conversation waits on the store. */
async function createAsSupplier(request: Request, session: TenantSession): Promise<Created> {
  const { input, plan, store, supplierId, files } = await planResellerConversationOf(
    request,
    session,
  );
  const attachments = await storeAttachments(fileStorage, session.tenantId, files);
  const { ticketId } = await saveWithAttachments(fileStorage, attachments, () =>
    createSupplierOpenedConversation(database, {
      store: { tenantId: store.tenantId, storeConnectionId: store.storeConnectionId },
      supplierId,
      authorId: session.userId,
      message: {
        topic: input.topic,
        category: plan.category,
        subject: plan.subject,
        body: input.body,
        attachments,
      },
    }),
  );
  await linkOpeningOrder({ ticketId, tenantId: store.tenantId, orderId: input.orderId, session });
  return { ticketId, recipient: "reseller" };
}

/**
 * POST /api/suporte/conversas: either side writes first. A reseller to the supplier of one of
 * their stores (multipart: storeConnectionId, supplierId, topic, situation, body, orderId, files);
 * a supplier to a store that sells its products (storeConnectionId, topic, body, orderId, files).
 */
export function handleCreateConversation(request: Request) {
  return handleApi("supplier_support.create", async () => {
    assertSameOrigin(request, environment.APP_URL);
    const session = await requireTenantRequest(request);
    assertAllowedWhileImpersonating({
      impersonatedBy: session.impersonatedBy,
      customerId: session.userId,
      functionName: "supplierSupport.createConversation",
      method: "POST",
    });
    const { ticketId, recipient } =
      session.profileKind === "supplier"
        ? await createAsSupplier(request, session)
        : await createAsReseller(request, session);
    logger.info("supplier_support.created", { tenantId: session.tenantId, ticketId, recipient });
    void notifyOtherSide(ticketId, recipient);
    return jsonResponse(201, { ticketId });
  });
}

async function saveReply(input: {
  session: TenantSession;
  viewer: ConversationViewer;
  ticketId: string;
  request: Request;
}) {
  const { session, viewer, ticketId } = input;
  const formData = await readUploadForm(input.request, session.userId);
  const reply = await parseConversationForm(
    replySupplierConversationSchema,
    { body: textField(formData, "body") },
    authorOf(session, viewer.side),
  );
  const files = await validateAttachments(formData);
  const attachments = await storeAttachments(fileStorage, session.tenantId, files);
  const isReseller = viewer.side === "reseller";
  return saveWithAttachments(fileStorage, attachments, () =>
    addTicketMessage(database, {
      ticketId,
      tenantId: isReseller ? session.tenantId : null,
      authorId: session.userId,
      kind: isReseller ? "reseller" : "reply",
      answeredBy: isReseller ? "platform" : "supplier",
      body: reply.body,
      attachments,
    }),
  );
}

/** POST /api/suporte/conversas/:ticketId/mensagens: a message from either side. */
export function handleConversationReply(request: Request, ticketIdParam: string | undefined) {
  return handleApi("supplier_support.reply", async () => {
    assertSameOrigin(request, environment.APP_URL);
    const session = await requireTenantRequest(request);
    assertAllowedWhileImpersonating({
      impersonatedBy: session.impersonatedBy,
      customerId: session.userId,
      functionName: "supplierSupport.reply",
      method: "POST",
    });
    const ticketId = parseId(ticketIdParam, "Conversa");
    const viewer = await conversationViewerOf(session);
    const conversation = await findConversationForViewer(database, { ticketId, viewer });
    if (conversation === null) {
      throw notFoundError("Conversa não encontrada. Volte à lista de conversas e abra de novo.");
    }
    const { status } = await saveReply({ session, viewer, ticketId, request });
    logger.info("supplier_support.replied", { ticketId, side: viewer.side, status });
    void notifyOtherSide(ticketId, viewer.side === "reseller" ? "supplier" : "reseller");
    return jsonResponse(201, { ok: true, status });
  });
}
