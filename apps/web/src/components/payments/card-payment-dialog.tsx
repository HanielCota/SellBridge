import { formatCents } from "@sellbridge/shared/money";
import { useForm } from "@tanstack/react-form";
import { useState } from "react";
import { FormErrorAlert, PendingSubmitButton } from "@/components/form/form-feedback";
import { liveFieldBindings, submitHandler } from "@/components/form/form-bindings";
import { TextField } from "@/components/form/form-field";
import { Icon } from "@/components/icons/icon";
import { LockIcon } from "@/components/icons/solar";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  cardFormSchema,
  maskCardExpiry,
  maskCardNumber,
  type CardFormInput,
} from "@/features/supplier-payments/card-form";
import { errorMessage } from "@/lib/errors";

const fields = cardFormSchema().shape;
const EMPTY_CARD: CardFormInput = { number: "", holderName: "", expiry: "", securityCode: "" };

function useCardForm(onPay: (card: CardFormInput) => Promise<void>) {
  const [failure, setFailure] = useState<string | null>(null);
  const form = useForm({
    defaultValues: EMPTY_CARD,
    validators: { onSubmit: cardFormSchema() },
    onSubmit: async ({ value }) => {
      setFailure(null);
      try {
        await onPay(value);
        // The card never stays in memory after it was charged.
        form.reset();
      } catch (error) {
        setFailure(errorMessage(error));
      }
    },
  });
  const clear = () => {
    form.reset();
    setFailure(null);
  };
  return { form, failure, clear };
}

type CardForm = ReturnType<typeof useCardForm>["form"];

function CardNumberAndName({ form, submitted }: { form: CardForm; submitted: boolean }) {
  return (
    <>
      <form.Field name="number" validators={{ onBlur: fields.number }}>
        {(field) => (
          <TextField
            id="card-number"
            label="Número do cartão"
            inputMode="numeric"
            autoComplete="cc-number"
            placeholder="0000 0000 0000 0000"
            {...liveFieldBindings(field, submitted)}
            onValueChange={(value) => field.handleChange(maskCardNumber(value))}
          />
        )}
      </form.Field>
      <form.Field name="holderName" validators={{ onBlur: fields.holderName }}>
        {(field) => (
          <TextField
            id="card-holder-name"
            label="Nome impresso no cartão"
            autoComplete="cc-name"
            autoCapitalize="characters"
            placeholder="ANA S SILVA"
            {...liveFieldBindings(field, submitted)}
          />
        )}
      </form.Field>
    </>
  );
}

function CardExpiryAndCode({ form, submitted }: { form: CardForm; submitted: boolean }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <form.Field name="expiry" validators={{ onBlur: fields.expiry }}>
        {(field) => (
          <TextField
            id="card-expiry"
            label="Validade"
            inputMode="numeric"
            autoComplete="cc-exp"
            placeholder="MM/AA"
            {...liveFieldBindings(field, submitted)}
            onValueChange={(value) => field.handleChange(maskCardExpiry(value))}
          />
        )}
      </form.Field>
      <form.Field name="securityCode" validators={{ onBlur: fields.securityCode }}>
        {(field) => (
          <TextField
            id="card-security-code"
            label="Código de segurança"
            hint="3 ou 4 números no verso do cartão"
            inputMode="numeric"
            autoComplete="cc-csc"
            placeholder="123"
            maxLength={4}
            {...liveFieldBindings(field, submitted)}
          />
        )}
      </form.Field>
    </div>
  );
}

/**
 * The reseller pays by card without leaving SellBridge: cash only, no installments. The card goes
 * straight to the payment through SellBridge's server and is never kept.
 */
export function CardPaymentDialog({
  open,
  onOpenChange,
  amountCents,
  payeeLine,
  onPay,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  amountCents: number;
  payeeLine: string;
  /** Charges the card; throws with a message the reseller can act on. */
  onPay: (card: CardFormInput) => Promise<void>;
}) {
  const { form, failure, clear } = useCardForm(onPay);
  const handleOpenChange = (next: boolean) => {
    // Closing forgets what was typed, so the card is not there when the dialog opens again.
    if (!next) clear();
    onOpenChange(next);
  };
  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="gap-5 sm:max-w-[30rem]">
        <DialogHeader>
          <DialogTitle>Pagar com cartão</DialogTitle>
          <DialogDescription>
            <strong className="block text-2xl font-semibold text-foreground">
              {formatCents(amountCents)}
            </strong>
            {payeeLine}
          </DialogDescription>
        </DialogHeader>
        <form.Subscribe selector={(state) => [state.submissionAttempts > 0, state.isSubmitting]}>
          {([submitted = false, submitting = false]) => (
            <form
              noValidate
              className="grid gap-4"
              onSubmit={submitHandler(() => form.handleSubmit())}
            >
              <CardNumberAndName form={form} submitted={submitted} />
              <CardExpiryAndCode form={form} submitted={submitted} />
              <FormErrorAlert message={failure} />
              <PendingSubmitButton
                size="lg"
                className="w-full"
                isPending={submitting}
                idleLabel={`Pagar ${formatCents(amountCents)} à vista`}
                pendingLabel="Pagando…"
              />
            </form>
          )}
        </form.Subscribe>
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <Icon icon={LockIcon} aria-hidden="true" className="mt-0.5 size-4 flex-none" />
          Os dados do cartão vão direto para o pagamento e não ficam guardados no SellBridge.
        </p>
      </DialogContent>
    </Dialog>
  );
}
