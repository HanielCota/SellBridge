import type { ResellerConversationStore } from "@sellbridge/database/repositories";
import type { NewResellerConversationSearch } from "@sellbridge/shared/schemas";
import {
  findResellerConversationTopic,
  type SupplierConversationTopicId,
} from "@sellbridge/shared/supplier-conversation-topics";
import { minimumDescriptionLength } from "@sellbridge/shared/support-topics";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { DESCRIPTION_FIELD_ID } from "@/components/support/new-ticket/description-step";
import { focusStepHeading, STEP_HEADING_IDS } from "@/components/support/new-ticket/step-parts";
import { useTicketFiles } from "@/components/support/new-ticket/use-new-ticket";
import { useConversationContactWarning } from "@/features/supplier-support/use-conversation-contact-warning";
import { myResellerStoresQueryOptions } from "@/features/supplier-support/supplier-support.queries";
import { postMultipart } from "@/features/support/upload";
import { errorMessage } from "@/lib/errors";

const createdSchema = z.object({ ticketId: z.uuid() });

/** Store, topic, message and photos: the supplier's form has no situation step. */
export const RESELLER_CONVERSATION_STEPS = 3;

interface ResellerConversationDraft {
  storeConnectionId: string;
  topicId: SupplierConversationTopicId;
  orderId: string | undefined;
  body: string;
  files: readonly File[];
}

function buildFormData(draft: ResellerConversationDraft): FormData {
  const formData = new FormData();
  formData.set("storeConnectionId", draft.storeConnectionId);
  formData.set("topic", draft.topicId);
  formData.set("orderId", draft.orderId ?? "");
  formData.set("body", draft.body);
  for (const file of draft.files) {
    formData.append("files", file);
  }
  return formData;
}

/**
 * The store: picked on screen, else the one in `loja` when it sells the supplier's products.
 * `null` means the supplier pressed "Alterar" and must pick again.
 */
function useResellerStoreChoice(search: NewResellerConversationSearch) {
  const stores = useQuery(myResellerStoresQueryOptions());
  const [choice, setChoice] = useState<string | null | undefined>(undefined);
  const storeId = choice === undefined ? search.loja : (choice ?? undefined);
  const store = (stores.data ?? []).find((item) => item.storeConnectionId === storeId);
  return { stores, store, setChoice };
}

/** Sends once; a failure keeps everything filled in and says what happened. */
function useSendResellerConversation() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  async function sendDraft(draft: ResellerConversationDraft) {
    if (isSending) {
      return;
    }
    setIsSending(true);
    setSendError(null);
    try {
      const response = await postMultipart("/api/suporte/conversas", buildFormData(draft));
      const created = createdSchema.parse(response);
      toast.success("Mensagem enviada. Avisamos quando o revendedor responder.");
      await queryClient.invalidateQueries({ queryKey: ["tickets"] });
      await navigate({
        to: "/suporte/conversas/$ticketId",
        params: { ticketId: created.ticketId },
      });
    } catch (error) {
      setSendError(errorMessage(error));
      setIsSending(false);
    }
  }
  return { isSending, sendError, sendDraft };
}

/** The text the supplier writes, with its too-short and contact warnings. */
function useResellerMessageBody() {
  const [body, setBody] = useState("");
  const [showTooShort, setShowTooShort] = useState(false);
  const contact = useConversationContactWarning(body);
  function writeBody(next: string) {
    setBody(next);
    setShowTooShort(false);
  }
  return { body, showTooShort, setShowTooShort, contact, writeBody };
}

/** A supplier's new conversation: the store, the topic, then the message, order and photos. */
export function useNewResellerConversation(search: NewResellerConversationSearch) {
  const storeChoice = useResellerStoreChoice(search);
  const attachments = useTicketFiles();
  const sending = useSendResellerConversation();
  const message = useResellerMessageBody();
  const [topicId, setTopicId] = useState<SupplierConversationTopicId | undefined>(undefined);
  const [orderId, setOrderId] = useState<string | undefined>(undefined);
  const topic = findResellerConversationTopic(topicId);
  const { store } = storeChoice;

  function pickStore(next: ResellerConversationStore | null) {
    storeChoice.setChoice(next === null ? null : next.storeConnectionId);
    setOrderId(undefined);
    focusStepHeading(next === null ? STEP_HEADING_IDS.store : STEP_HEADING_IDS.topic);
  }

  function pickTopic(next: SupplierConversationTopicId | undefined) {
    setTopicId(next);
    focusStepHeading(next === undefined ? STEP_HEADING_IDS.topic : STEP_HEADING_IDS.description);
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (store === undefined || topic === undefined) {
      return;
    }
    message.contact.noteSendAttempt();
    if (message.body.trim().length < minimumDescriptionLength(undefined)) {
      message.setShowTooShort(true);
      document.getElementById(DESCRIPTION_FIELD_ID)?.focus();
      return;
    }
    await sending.sendDraft({
      storeConnectionId: store.storeConnectionId,
      topicId: topic.id,
      orderId,
      body: message.body,
      files: attachments.files,
    });
  }

  return {
    stores: storeChoice.stores,
    store,
    topic,
    orderId,
    attachments,
    isSending: sending.isSending,
    sendError: message.contact.unlessWarned(sending.sendError),
    body: message.body,
    showTooShort: message.showTooShort,
    contactWarning: message.contact.warning,
    writeBody: message.writeBody,
    pickStore,
    pickTopic,
    pickOrder: setOrderId,
    send,
  };
}
