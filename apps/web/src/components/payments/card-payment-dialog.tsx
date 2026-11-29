import { formatPhone } from "@sellbridge/shared/account-documents";
import { formatCep } from "@sellbridge/shared/billing-address";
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
  maskHolderDocument,
  type CardFormInput,
  type CardHolderContact,
} from "@/features/supplier-payments/card-form";
import { errorMessage } from "@/lib/errors";

const fields = cardFormSchema().shape;

/** The card fields start empty; the owner's CPF or CNPJ, phone, CEP and number come filled. */
function startingValues(contact: CardHolderContact): CardFormInput {
  return {
    number: "",
    holderName: "",
    expiry: "",
    securityCode: "",
    holderDocument: maskHolderDocument(contact.holderDocument),
    phone: formatPhone(contact.phone),
    cep: formatCep(contact.cep),
    addressNumber: contact.addressNumber,
  };
}

function useCardForm(onPay: (card: CardFormInput) => Promise<void>, contact: CardHolderContact) {
  const [failure, setFailure] = useState<string | null>(null);
  const form = useForm({
    defaultValues: startingValues(contact),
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

/** Who owns the card, for the bank's check: filled from the account, editable here. */
function ContactFields({ form, submitted }: { form: CardForm; submitted: boolean }) {
  return (
    <fieldset className="grid gap-3">
      <legend className="mb-1 text-sm text-muted-foreground">
        Dados do dono do cartão, para o banco conferir a compra
      </legend>
      <form.Field name="holderDocument" validators={{ onBlur: fields.holderDocument }}>
        {(field) => (
          <TextField
            id="card-holder-document"
            label="CPF ou CNPJ do dono do cartão"
            placeholder="123.456.789-09"
            {...liveFieldBindings(field, submitted)}
            onValueChange={(value) => field.handleChange(maskHolderDocument(value))}
          />
        )}
      </form.Field>
      <form.Field name="phone" validators={{ onBlur: fields.phone }}>
        {(field) => (
          <TextField
            id="card-holder-phone"
            label="Celular com DDD"
            inputMode="tel"
            autoComplete="tel-national"
            placeholder="(11) 98765-4321"
            {...liveFieldBindings(field, submitted)}
            onValueChange={(value) => field.handleChange(formatPhone(value))}
          />
        )}
      </form.Field>
      <div className="grid grid-cols-2 gap-3">
        <form.Field name="cep" validators={{ onBlur: fields.cep }}>
          {(field) => (
            <TextField
              id="card-holder-cep"
              label="CEP"
              inputMode="numeric"
              autoComplete="postal-code"
              placeholder="01310-100"
              {...liveFieldBindings(field, submitted)}
              onValueChange={(value) => field.handleChange(formatCep(value))}
            />
          )}
        </form.Field>
        <form.Field name="addressNumber" validators={{ onBlur: fields.addressNumber }}>
          {(field) => (
            <TextField
              id="card-holder-address-number"
              label="Número do endereço"
              placeholder="100 ou s/n"
              {...liveFieldBindings(field, submitted)}
            />
          )}
        </form.Field>
      </div>
    </fieldset>
  );
}

function CardPrivacyNote() {
  return (
    <p className="flex items-start gap-2 text-sm text-muted-foreground">
      <Icon icon={LockIcon} aria-hidden="true" className="mt-0.5 size-4 flex-none" />
      Os dados do cartão vão direto para o pagamento e não ficam guardados no SellBridge.
    </p>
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
  contact,
  onPay,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  amountCents: number;
  payeeLine: string;
  /** The account's phone, CEP and address number, to fill the contact fields. */
  contact: CardHolderContact;
  /** Charges the card; throws with a message the reseller can act on. */
  onPay: (card: CardFormInput) => Promise<void>;
}) {
  const { form, failure, clear } = useCardForm(onPay, contact);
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
              <ContactFields form={form} submitted={submitted} />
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
        <CardPrivacyNote />
      </DialogContent>
    </Dialog>
  );
}
