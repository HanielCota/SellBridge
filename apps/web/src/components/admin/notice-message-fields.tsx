import { ticketBodySchema, ticketSubjectSchema } from "@sellbridge/shared/schemas";
import { TextField } from "@/components/form/form-field";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const SUBJECT_MAX_LENGTH = 120;
const BODY_MAX_LENGTH = 5000;

export interface NoticeMessage {
  subject: string;
  body: string;
}

export const EMPTY_NOTICE_MESSAGE: NoticeMessage = { subject: "", body: "" };

export interface NoticeMessageErrors {
  subject: string | null;
  body: string | null;
}

function firstIssue(result: { success: boolean; error?: { issues: { message: string }[] } }) {
  if (result.success) {
    return null;
  }
  return result.error?.issues[0]?.message ?? null;
}

/** The same limits the server checks, shown beside each field. */
export function noticeMessageErrors(message: NoticeMessage): NoticeMessageErrors {
  return {
    subject: firstIssue(ticketSubjectSchema.safeParse(message.subject)),
    body: firstIssue(ticketBodySchema.safeParse(message.body)),
  };
}

export function hasNoticeErrors(errors: NoticeMessageErrors): boolean {
  return errors.subject !== null || errors.body !== null;
}

/** Subject and message of a notice; errors show once the team tried to send. */
export function NoticeMessageFields({
  idPrefix,
  message,
  showErrors,
  onChange,
}: {
  idPrefix: string;
  message: NoticeMessage;
  showErrors: boolean;
  onChange: (message: NoticeMessage) => void;
}) {
  const errors = showErrors ? noticeMessageErrors(message) : { subject: null, body: null };
  const bodyId = `${idPrefix}-body`;
  const bodyHintId = `${bodyId}-hint`;
  const bodyErrorId = `${bodyId}-error`;
  return (
    <>
      <TextField
        id={`${idPrefix}-subject`}
        label="Assunto"
        placeholder="Ex.: A Shopee já está liberada"
        maxLength={SUBJECT_MAX_LENGTH}
        autoComplete="off"
        value={message.subject}
        errors={errors.subject === null ? [] : [errors.subject]}
        onValueChange={(subject) => onChange({ ...message, subject })}
      />
      <div className="grid gap-2">
        <Label htmlFor={bodyId}>Mensagem</Label>
        <Textarea
          id={bodyId}
          rows={6}
          maxLength={BODY_MAX_LENGTH}
          placeholder="Ex.: Já dá para conectar a sua loja da Shopee. Entre em Lojas e clique em Conectar."
          value={message.body}
          aria-invalid={errors.body === null ? undefined : true}
          aria-describedby={errors.body === null ? bodyHintId : `${bodyErrorId} ${bodyHintId}`}
          onChange={(event) => onChange({ ...message, body: event.target.value })}
        />
        {errors.body === null ? null : (
          <p id={bodyErrorId} className="text-sm text-destructive">
            {errors.body}
          </p>
        )}
        <p id={bodyHintId} className="text-sm text-muted-foreground">
          {message.body.length.toLocaleString("pt-BR")} de {BODY_MAX_LENGTH.toLocaleString("pt-BR")}{" "}
          caracteres. O revendedor vê no sininho e pode responder no chamado.
        </p>
      </div>
    </>
  );
}
