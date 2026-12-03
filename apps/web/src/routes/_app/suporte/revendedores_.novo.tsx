import {
  newResellerConversationSearchSchema,
  type NewResellerConversationSearch,
} from "@sellbridge/shared/schemas";
import { RESELLER_CONVERSATION_TOPICS } from "@sellbridge/shared/supplier-conversation-topics";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { FormErrorAlert } from "@/components/form/form-feedback";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { OrderPicker } from "@/components/supplier-support/new-conversation/order-picker";
import { ResellerStoreStep } from "@/components/supplier-support/new-conversation/reseller-store-step";
import { ConversationTopicStep } from "@/components/supplier-support/new-conversation/topic-step";
import {
  RESELLER_CONVERSATION_STEPS,
  useNewResellerConversation,
} from "@/components/supplier-support/new-conversation/use-new-reseller-conversation";
import { AttachmentInput } from "@/components/support/attachment-input";
import { DescriptionStep, SendFooter } from "@/components/support/new-ticket/description-step";
import { AnsweredStep } from "@/components/support/new-ticket/step-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export const Route = createFileRoute("/_app/suporte/revendedores_/novo")({
  validateSearch: newResellerConversationSearchSchema,
  // A store writes to its suppliers from its own page.
  beforeLoad: ({ context }) => {
    if (context.session.profileKind === "seller") {
      throw redirect({ to: "/suporte/fornecedores/novo" });
    }
  },
  head: () => ({ meta: [{ title: "Falar com um revendedor | SellBridge" }] }),
  component: NewResellerConversationPage,
});

type Flow = ReturnType<typeof useNewResellerConversation>;

const RESELLER_PROMISE = "O revendedor responde aqui. Avisamos você quando ele responder.";

function StoreAndTopicSteps({ flow }: { flow: Flow }) {
  const { store, topic } = flow;
  if (store === undefined) {
    return (
      <ResellerStoreStep
        stores={flow.stores.data ?? []}
        total={RESELLER_CONVERSATION_STEPS}
        onPick={flow.pickStore}
      />
    );
  }
  return (
    <>
      <AnsweredStep
        number={1}
        answer={`${store.storeName} · ${store.resellerName}`}
        changeLabel="Alterar a loja"
        onChange={() => flow.pickStore(null)}
      />
      {topic === undefined ? (
        <ConversationTopicStep
          total={RESELLER_CONVERSATION_STEPS}
          topics={RESELLER_CONVERSATION_TOPICS}
          onPick={flow.pickTopic}
        />
      ) : (
        <AnsweredStep
          number={2}
          answer={topic.label}
          changeLabel="Alterar o assunto"
          onChange={() => flow.pickTopic(undefined)}
        />
      )}
    </>
  );
}

function WritingSteps({ flow }: { flow: Flow }) {
  const { store, topic, attachments } = flow;
  if (store === undefined || topic === undefined) {
    return null;
  }
  return (
    <>
      <DescriptionStep
        number={RESELLER_CONVERSATION_STEPS}
        question={topic.question}
        example={topic.example}
        notice={null}
        value={flow.body}
        isTooShort={flow.showTooShort}
        tooShortMessage="Conte um pouco mais para o revendedor entender o caso."
        contactWarning={flow.contactWarning}
        onChange={flow.writeBody}
        onPaste={attachments.pasteFiles}
      />
      <OrderPicker
        storeConnectionId={store.storeConnectionId}
        value={flow.orderId}
        suggested={topic.suggestsOrder}
        prefilled={null}
        reader="o revendedor"
        onChange={flow.pickOrder}
      />
      <AttachmentInput
        files={attachments.files}
        rejected={attachments.rejected}
        tip={null}
        onAdd={attachments.addFiles}
        onRemove={attachments.removeFile}
      />
      <p className="text-sm text-muted-foreground">
        Por segurança, não envie telefone, e-mail ou redes sociais. A conversa fica toda aqui.
      </p>
      <FormErrorAlert
        message={
          flow.sendError === null ? null : `${flow.sendError} O que você escreveu continua aqui.`
        }
      />
      <SendFooter
        promise={RESELLER_PROMISE}
        isSending={flow.isSending}
        submitLabel="Enviar mensagem"
        showsSupportHours={false}
      />
    </>
  );
}

function NewResellerConversationForm({ search }: { search: NewResellerConversationSearch }) {
  const flow = useNewResellerConversation(search);
  if (flow.stores.isPending) {
    return <Skeleton className="h-48 rounded-2xl" aria-label="Carregando lojas" />;
  }
  return (
    <form noValidate className="grid gap-6" onSubmit={flow.send}>
      <StoreAndTopicSteps flow={flow} />
      <WritingSteps flow={flow} />
    </form>
  );
}

function NewResellerConversationPage() {
  const search = Route.useSearch();
  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <PageHeader
        back={<BackLink to="/suporte/revendedores" label="Revendedores" />}
        title="Falar com um revendedor"
        description="Avise sobre um pedido, um produto, o estoque ou o preço."
      />
      <Card>
        <CardContent className="space-y-6">
          <NewResellerConversationForm search={search} />
        </CardContent>
      </Card>
    </div>
  );
}
