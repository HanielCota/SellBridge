import { ArrowLeftIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import type { ProfileKind } from "@sellbridge/shared/profile-kind";
import { newTicketSearchSchema, type NewTicketSearch } from "@sellbridge/shared/schemas";
import { supportTopicsFor } from "@sellbridge/shared/support-topics";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useCanGoBack, useRouter } from "@tanstack/react-router";
import { FormErrorAlert } from "@/components/form/form-feedback";
import { PageHeader } from "@/components/layout/page-header";
import { AttachmentInput } from "@/components/support/attachment-input";
import { AssistantAnswer, ResolvedButton } from "@/components/support/new-ticket/assistant-answer";
import { SituationStep, TopicStep } from "@/components/support/new-ticket/choice-steps";
import { DescriptionStep, SendFooter } from "@/components/support/new-ticket/description-step";
import { AnsweredStep } from "@/components/support/new-ticket/step-parts";
import { OrderStep } from "@/components/support/new-ticket/order-step";
import { useNewTicket } from "@/components/support/new-ticket/use-new-ticket";
import { TicketSubjectList, hasTicketSubject } from "@/components/support/ticket-subject";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { newTicketBackLabel, newTicketOrigin } from "@/features/support/new-ticket-origin";
import { responsePromise } from "@/features/support/support-copy";
import { getTicketAboutPreview } from "@/features/support/support.functions";

export const Route = createFileRoute("/_app/suporte/novo")({
  validateSearch: newTicketSearchSchema,
  head: () => ({ meta: [{ title: "Novo chamado | SellBridge" }] }),
  component: NewTicketPage,
});

function ChoiceSteps({ flow, kind }: { flow: ReturnType<typeof useNewTicket>; kind: ProfileKind }) {
  const { topic, situation } = flow;
  return (
    <>
      {topic === undefined ? (
        <TopicStep kind={kind} topics={supportTopicsFor(kind)} onPick={flow.pickTopic} />
      ) : (
        <AnsweredStep
          number={1}
          answer={topic.label}
          changeLabel="Alterar o assunto"
          onChange={flow.changeTopic}
        />
      )}
      {topic === undefined || !flow.needsSituation ? null : situation === undefined ? (
        <SituationStep situations={topic.situations} onPick={flow.pickSituation} />
      ) : (
        <AnsweredStep
          number={2}
          answer={situation.label}
          changeLabel="Alterar o que está acontecendo"
          onChange={flow.changeSituation}
        />
      )}
    </>
  );
}

function WritingSteps({ flow }: { flow: ReturnType<typeof useNewTicket> }) {
  const { topic, situation, attachments } = flow;
  if (topic === undefined || !flow.isReadyToWrite) {
    return null;
  }
  // The writing part enters as one, the moment the choices above are made.
  return (
    <div className="motion-rise grid gap-6">
      {flow.asksForOrder ? (
        <OrderStep order={flow.pickedOrder} onPick={flow.pickOrder} onClear={flow.clearOrder} />
      ) : null}
      <DescriptionStep
        number={flow.needsSituation ? 3 : 2}
        question={situation?.question ?? topic.question}
        example={situation?.example ?? topic.example}
        notice={situation?.notice ?? null}
        value={flow.body}
        isTooShort={flow.showTooShort}
        onChange={flow.writeBody}
        onPaste={attachments.pasteFiles}
      />
      <AttachmentInput
        files={attachments.files}
        rejected={attachments.rejected}
        tip={situation?.attachmentTip ?? null}
        onAdd={attachments.addFiles}
        onRemove={attachments.removeFile}
      />
      {flow.assistantAnswer === null ? null : <AssistantAnswer answer={flow.assistantAnswer} />}
      <FormErrorAlert
        message={
          flow.sendError === null ? null : `${flow.sendError} O que você escreveu continua aqui.`
        }
      />
      <WritingFooter flow={flow} />
    </div>
  );
}

/** Sends the ticket; once the assistant answered, also offers "Resolveu meu problema". */
function WritingFooter({ flow }: { flow: ReturnType<typeof useNewTicket> }) {
  const promise = responsePromise(flow.situation?.priority ?? "normal");
  if (flow.assistantAnswer === null) {
    return (
      <SendFooter
        promise={promise}
        isSending={flow.isSending || flow.isAskingAssistant}
        busyLabel={flow.isAskingAssistant ? "Um momento…" : "Enviando…"}
      />
    );
  }
  return (
    <SendFooter promise={promise} isSending={flow.isSending} submitLabel="Ainda preciso de ajuda">
      <ResolvedButton
        isResolving={flow.isResolvingWithAssistant}
        onResolve={() => void flow.resolveWithAssistant()}
      />
    </SendFooter>
  );
}

function NewTicketForm({ kind, search }: { kind: ProfileKind; search: NewTicketSearch }) {
  const flow = useNewTicket(kind, search);
  return (
    <form noValidate className="grid gap-6" onSubmit={flow.send}>
      <ChoiceSteps flow={flow} kind={kind} />
      <WritingSteps flow={flow} />
    </form>
  );
}

/**
 * Back to where the form was opened: stepping back in history keeps that page's filters (a
 * listing opened from "No ar" returns to "No ar"); opened from a shared link, it goes to the page.
 */
function BackToOrigin({ search, kind }: { search: NewTicketSearch; kind: ProfileKind }) {
  const origin = newTicketOrigin(search);
  const canGoBack = useCanGoBack();
  const router = useRouter();
  return (
    <Button asChild variant="ghost" size="sm" className="-ml-3 w-fit print:hidden">
      <Link
        {...origin}
        onClick={(event) => {
          if (!canGoBack) return;
          // A new-tab click keeps the plain link.
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
          event.preventDefault();
          router.history.back();
        }}
      >
        <Icon icon={ArrowLeftIcon} aria-hidden="true" />
        {newTicketBackLabel(origin, kind)}
      </Link>
    </Button>
  );
}

function NewTicketPage() {
  const { session } = Route.useRouteContext();
  const search = Route.useSearch();
  // As wide as the navigation bar above it, like every other page of the app.
  return (
    <div className="w-full space-y-6">
      <PageHeader
        back={<BackToOrigin search={search} kind={session.profileKind} />}
        title="Novo chamado"
      />
      <Card className="motion-rise">
        <CardContent className="space-y-6">
          <TicketAboutPreview />
          <NewTicketForm kind={session.profileKind} search={search} />
        </CardContent>
      </Card>
    </div>
  );
}

/** What the ticket will be about, when the form was opened from an order, store or listing. */
function TicketAboutPreview() {
  const search = Route.useSearch();
  const ids = { orderId: search.pedido, storeConnectionId: search.loja, listingId: search.anuncio };
  const linked = Object.values(ids).some((id) => id !== undefined);
  const preview = useQuery({
    queryKey: ["tickets", "about-preview", ids],
    queryFn: () => getTicketAboutPreview({ data: ids }),
    enabled: linked,
  });
  if (!linked || preview.data === undefined || !hasTicketSubject(preview.data)) {
    return null;
  }
  return (
    <section className="space-y-2.5 rounded-2xl bg-muted/50 p-4" aria-label="Sobre">
      <h2 className="text-sm text-muted-foreground">O chamado vai junto com</h2>
      <TicketSubjectList subject={preview.data} />
    </section>
  );
}
