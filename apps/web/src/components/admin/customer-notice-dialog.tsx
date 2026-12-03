import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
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
import { adminOpenCustomerTicket } from "@/features/admin/customer-notice.functions";
import { errorMessage } from "@/lib/errors";
import {
  EMPTY_NOTICE_MESSAGE,
  hasNoticeErrors,
  type NoticeMessage,
  NoticeMessageFields,
  noticeMessageErrors,
} from "./notice-message-fields";

interface NoticeCustomer {
  id: string;
  name: string;
}

function useOpenTicket(customer: NoticeCustomer, onDone: () => void) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: async (message: NoticeMessage) =>
      adminOpenCustomerTicket({ data: { userId: customer.id, ...message } }),
    onSuccess: async ({ ticketId }) => {
      toast.success(`Chamado aberto. ${customer.name} vê no sininho.`, {
        action: {
          label: "Ver chamado",
          onClick: () => void navigate({ to: "/admin/chamados/$ticketId", params: { ticketId } }),
        },
      });
      await queryClient.invalidateQueries({ queryKey: ["customers"] });
      onDone();
    },
  });
}

function NoticeForm({ customer, onClose }: { customer: NoticeCustomer; onClose: () => void }) {
  const [message, setMessage] = useState<NoticeMessage>(EMPTY_NOTICE_MESSAGE);
  const [triedToSend, setTriedToSend] = useState(false);
  const open = useOpenTicket(customer, onClose);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTriedToSend(true);
    if (hasNoticeErrors(noticeMessageErrors(message)) || open.isPending) {
      return;
    }
    open.mutate(message);
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="grid gap-3">
      <FormErrorAlert message={open.isError ? errorMessage(open.error) : null} />
      <NoticeMessageFields
        idPrefix="customer-notice"
        message={message}
        showErrors={triedToSend}
        onChange={setMessage}
      />
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" disabled={open.isPending}>
          {open.isPending ? "Abrindo…" : "Abrir chamado"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** "Novo chamado": the team writes first, on the reseller's account, and they can reply. */
export function CustomerNoticeButton({
  customer,
  disabledReason,
}: {
  customer: NoticeCustomer;
  disabledReason: string | null;
}) {
  const [open, setOpen] = useState(false);
  if (disabledReason !== null) {
    return null;
  }
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Novo chamado
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="grid-cols-[minmax(0,1fr)] gap-5 rounded-[1.75rem] p-5 sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Novo chamado para {customer.name}</DialogTitle>
            <DialogDescription>
              O chamado abre na conta do revendedor com a sua mensagem. Ele vê no sininho quando
              entrar e responde no próprio chamado.
            </DialogDescription>
          </DialogHeader>
          {open ? <NoticeForm customer={customer} onClose={() => setOpen(false)} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
