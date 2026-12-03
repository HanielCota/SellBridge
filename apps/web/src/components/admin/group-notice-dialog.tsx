import {
  ONBOARDING_STEP_LABELS,
  ONBOARDING_STEPS,
  type OnboardingStep,
} from "@sellbridge/shared/customer-health";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  adminPreviewGroupNotice,
  adminSendGroupNotice,
} from "@/features/admin/customer-notice.functions";
import { errorMessage } from "@/lib/errors";
import {
  EMPTY_NOTICE_MESSAGE,
  hasNoticeErrors,
  type NoticeMessage,
  NoticeMessageFields,
  noticeMessageErrors,
} from "./notice-message-fields";

const ALL_SUPPLIERS = "all";
/** The group asked for first: resellers who stopped before connecting a store. */
const DEFAULT_STEP: OnboardingStep = "store";

const STEP_OPTION_LABELS: Record<OnboardingStep, string> = {
  holder: `1. ${ONBOARDING_STEP_LABELS.holder}`,
  supplier: `2. ${ONBOARDING_STEP_LABELS.supplier}`,
  store: `3. ${ONBOARDING_STEP_LABELS.store}`,
  listing: `4. ${ONBOARDING_STEP_LABELS.listing}`,
};

interface SupplierOption {
  id: string;
  name: string;
}

interface Audience {
  step: OnboardingStep;
  supplier: string | undefined;
}

function resellersLabel(count: number): string {
  return count === 1 ? "1 revendedor" : `${count.toLocaleString("pt-BR")} revendedores`;
}

function useGroupPreview(audience: Audience) {
  return useQuery({
    queryKey: ["customers", "group-notice", audience.step, audience.supplier ?? ALL_SUPPLIERS],
    queryFn: async () => adminPreviewGroupNotice({ data: audience }),
  });
}

/** Who the group is, by name, so the team checks it before sending. */
function GroupPreview({ query }: { query: ReturnType<typeof useGroupPreview> }) {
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
        Nenhum revendedor parou nesse passo. Escolha outro passo ou fornecedor.
      </p>
    );
  }
  const others = count - names.length;
  return (
    <p className="rounded-xl bg-muted px-4 py-3 text-sm" aria-live="polite">
      <strong>{resellersLabel(count)}</strong> {count === 1 ? "vai" : "vão"} receber:{" "}
      {names.join(", ")}
      {others > 0 ? ` e mais ${others.toLocaleString("pt-BR")}` : ""}.
      {count === 1 ? " Ele recebe um chamado próprio." : " Cada um recebe um chamado próprio."}
    </p>
  );
}

function AudienceFields({
  audience,
  suppliers,
  onChange,
}: {
  audience: Audience;
  suppliers: readonly SupplierOption[];
  onChange: (audience: Audience) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="grid gap-2">
        <Label htmlFor="group-notice-step">Parou no passo</Label>
        <Select
          value={audience.step}
          onValueChange={(value) => {
            const step = ONBOARDING_STEPS.find((option) => option === value);
            if (step !== undefined) {
              onChange({ ...audience, step });
            }
          }}
        >
          <SelectTrigger id="group-notice-step" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ONBOARDING_STEPS.map((step) => (
              <SelectItem key={step} value={step}>
                {STEP_OPTION_LABELS[step]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="group-notice-supplier">Fornecedor</Label>
        <Select
          value={audience.supplier ?? ALL_SUPPLIERS}
          onValueChange={(value) =>
            onChange({ ...audience, supplier: value === ALL_SUPPLIERS ? undefined : value })
          }
        >
          <SelectTrigger id="group-notice-supplier" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_SUPPLIERS}>Todos os fornecedores</SelectItem>
            {suppliers.map((supplier) => (
              <SelectItem key={supplier.id} value={supplier.id}>
                {supplier.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}

function useSendGroup(onDone: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: Audience & NoticeMessage) => adminSendGroupNotice({ data: input }),
    onSuccess: async ({ sent }) => {
      toast.success(`Mensagem enviada para ${resellersLabel(sent)}. Cada um vê no sininho.`);
      await queryClient.invalidateQueries({ queryKey: ["customers"] });
      onDone();
    },
  });
}

function GroupForm({
  initialSupplier,
  suppliers,
  onClose,
}: {
  initialSupplier: string | undefined;
  suppliers: readonly SupplierOption[];
  onClose: () => void;
}) {
  const [audience, setAudience] = useState<Audience>({
    step: DEFAULT_STEP,
    supplier: initialSupplier,
  });
  const [message, setMessage] = useState<NoticeMessage>(EMPTY_NOTICE_MESSAGE);
  const [triedToSend, setTriedToSend] = useState(false);
  const preview = useGroupPreview(audience);
  const send = useSendGroup(onClose);
  const count = preview.data?.count ?? 0;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTriedToSend(true);
    if (hasNoticeErrors(noticeMessageErrors(message)) || count === 0 || send.isPending) {
      return;
    }
    send.mutate({ ...audience, ...message });
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="grid gap-4">
      <FormErrorAlert message={send.isError ? errorMessage(send.error) : null} />
      <AudienceFields audience={audience} suppliers={suppliers} onChange={setAudience} />
      <GroupPreview query={preview} />
      <NoticeMessageFields
        idPrefix="group-notice"
        message={message}
        showErrors={triedToSend}
        onChange={setMessage}
      />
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

/** "Mensagem para um grupo": one ticket per reseller stopped at a first step. */
export function GroupNoticeButton({
  initialSupplier,
  suppliers,
}: {
  initialSupplier: string | undefined;
  suppliers: readonly SupplierOption[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Mensagem para um grupo
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="grid-cols-[minmax(0,1fr)] gap-5 rounded-[1.75rem] p-5 sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Mensagem para um grupo</DialogTitle>
            <DialogDescription>
              Para quem parou nos primeiros passos. Cada revendedor recebe um chamado com a sua
              mensagem, vê no sininho e responde nele.
            </DialogDescription>
          </DialogHeader>
          {open ? (
            <GroupForm
              initialSupplier={initialSupplier}
              suppliers={suppliers}
              onClose={() => setOpen(false)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
