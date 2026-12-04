import { supplierNoticeSchema } from "@sellbridge/shared/schemas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { PlainIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { FormErrorAlert } from "@/components/form/form-feedback";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  previewSupplierNotice,
  sendSupplierNotice,
} from "@/features/supplier-support/supplier-notice.functions";
import { errorMessage } from "@/lib/errors";

const BODY_MAX_LENGTH = 5000;
const BODY_ID = "supplier-notice-body";
const BODY_HINT_ID = `${BODY_ID}-hint`;
const BODY_ERROR_ID = `${BODY_ID}-error`;

function resellersLabel(count: number): string {
  return count === 1 ? "1 revendedor" : `${count.toLocaleString("pt-BR")} revendedores`;
}

/** The same check the server runs, contacts included, shown under the field. */
function bodyError(body: string): string | null {
  const result = supplierNoticeSchema.safeParse({ body });
  if (result.success) {
    return null;
  }
  return result.error.issues[0]?.message ?? "Confira a mensagem.";
}

function useNoticePreview() {
  return useQuery({
    queryKey: ["tickets", "conversations", "notice-preview"],
    queryFn: async () => previewSupplierNotice(),
  });
}

/** Who gets it, by name, before sending. */
function NoticePreview({ query }: { query: ReturnType<typeof useNoticePreview> }) {
  if (query.isPending) {
    return <Skeleton className="h-12 rounded-xl" aria-label="Contando revendedores" />;
  }
  if (query.isError) {
    return <FormErrorAlert message={errorMessage(query.error)} />;
  }
  const { count, names } = query.data;
  if (count === 0) {
    return (
      <p className="rounded-xl bg-muted px-4 py-3 text-sm" aria-live="polite">
        Nenhuma loja vende os seus produtos agora. O aviso fica disponível quando uma loja conectar.
      </p>
    );
  }
  const others = count - names.length;
  return (
    <p className="rounded-xl bg-muted px-4 py-3 text-sm" aria-live="polite">
      <strong>{resellersLabel(count)}</strong> {count === 1 ? "vai" : "vão"} receber:{" "}
      {names.join(", ")}
      {others > 0 ? ` e mais ${others.toLocaleString("pt-BR")}` : ""}.
      {count === 1
        ? " A loja recebe uma conversa própria."
        : " Cada loja recebe uma conversa própria."}
    </p>
  );
}

function useSendNotice(onDone: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: string) => sendSupplierNotice({ data: { body } }),
    onSuccess: async ({ sent }) => {
      toast.success(
        `Aviso enviado para ${resellersLabel(sent)}. ${sent === 1 ? "Aparece no sininho da loja." : "Aparece no sininho de cada loja."}`,
      );
      await queryClient.invalidateQueries({ queryKey: ["tickets", "conversations"] });
      onDone();
    },
  });
}

function NoticeForm({ onClose }: { onClose: () => void }) {
  const [body, setBody] = useState("");
  const [triedToSend, setTriedToSend] = useState(false);
  const preview = useNoticePreview();
  const send = useSendNotice(onClose);
  const count = preview.data?.count ?? 0;
  const error = triedToSend ? bodyError(body) : null;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTriedToSend(true);
    if (bodyError(body) !== null || count === 0 || send.isPending) {
      return;
    }
    send.mutate(body);
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="grid gap-4">
      <FormErrorAlert message={send.isError ? errorMessage(send.error) : null} />
      <NoticePreview query={preview} />
      <div className="grid gap-2">
        <Label htmlFor={BODY_ID}>Mensagem</Label>
        <Textarea
          id={BODY_ID}
          value={body}
          maxLength={BODY_MAX_LENGTH}
          rows={6}
          onChange={(event) => setBody(event.target.value)}
          placeholder="Ex.: a partir de segunda, os pedidos feitos até 14h saem no mesmo dia."
          aria-invalid={error !== null}
          aria-describedby={error === null ? BODY_HINT_ID : `${BODY_HINT_ID} ${BODY_ERROR_ID}`}
        />
        <p id={BODY_HINT_ID} className="text-footnote text-muted-foreground">
          Telefone, e-mail e redes sociais não podem ser enviados.
        </p>
        {error === null ? null : (
          <p id={BODY_ERROR_ID} className="text-footnote text-destructive" role="alert">
            {error}
          </p>
        )}
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" disabled={send.isPending || count === 0}>
          {send.isPending ? "Enviando…" : `Enviar para ${resellersLabel(count)}`}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** "Aviso para todas as lojas": the same message to every reseller selling the brand. */
export function SupplierNoticeButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Icon icon={PlainIcon} aria-hidden="true" />
        Aviso para todas as lojas
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="grid-cols-[minmax(0,1fr)] gap-5 rounded-[1.75rem] p-5 sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Aviso para todas as lojas</DialogTitle>
            <DialogDescription>
              Cada revendedor que vende os seus produtos recebe uma conversa com a sua mensagem, vê
              no sininho e responde nela.
            </DialogDescription>
          </DialogHeader>
          {open ? <NoticeForm onClose={() => setOpen(false)} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
