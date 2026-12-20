import { type ComponentProps, useState } from "react";
import { formatCep } from "@sellbridge/shared/billing-address";
import type { DeliveryAddress } from "@sellbridge/shared/schemas";
import { StateField } from "@/components/admin-suppliers/state-field";
import { Button } from "@/components/ui/button";
import type { CepAddress } from "@/features/cities/cep-lookup";
import { useCepAutofill } from "@/features/cities/use-cep-autofill";
import type { ForwardErrors } from "@/features/fulfillment/forward-errors";
import { addressLines, addressReady } from "@/features/fulfillment/forward-steps";
import { Field } from "../shipment-field";

export const FORWARD_FIELD_ID_PREFIX = "forward-";

const ADDRESS_KEYS = [
  "postalCode",
  "street",
  "number",
  "complement",
  "neighborhood",
  "city",
  "state",
] as const satisfies readonly (keyof DeliveryAddress)[];

const ADDRESS_LABELS: Record<(typeof ADDRESS_KEYS)[number], string> = {
  street: "Rua",
  number: "Número",
  complement: "Complemento (opcional)",
  neighborhood: "Bairro",
  city: "Cidade",
  state: "Estado",
  postalCode: "CEP",
};

/**
 * Limits and the phone keyboard for the fields that need them (a house number can be "s/n", so it
 * keeps the full keyboard). Autofill stays off: the browser would offer the reseller's own
 * addresses, and this is the buyer's.
 */
const ADDRESS_INPUTS: Partial<
  Record<
    keyof DeliveryAddress,
    Pick<ComponentProps<"input">, "inputMode" | "maxLength" | "placeholder">
  >
> = {
  postalCode: { inputMode: "numeric", maxLength: 9, placeholder: "00000-000" },
};

const CEP_HINT = "Digite o CEP: rua, bairro e cidade vêm sozinhos.";

type AddressChange = (key: keyof DeliveryAddress, value: string) => void;

/** Who receives the parcel, as the label printed it. */
export function RecipientField({
  address,
  errors,
  onChange,
}: {
  address: DeliveryAddress;
  errors: ForwardErrors;
  onChange: AddressChange;
}) {
  return (
    <Field
      id={`${FORWARD_FIELD_ID_PREFIX}recipient`}
      label="Nome de quem recebe"
      autoComplete="off"
      placeholder="Ex.: Maria Souza"
      value={address.recipient}
      error={errors.recipient ?? null}
      onChange={(value) => onChange("recipient", value)}
    />
  );
}

/**
 * The address as a ready card to confirm; "Corrigir endereço" opens the fields. An address with a
 * problem opens straight in the fields, the problem under each one.
 */
export function AddressCheck({
  address,
  marketplace,
  errors,
  onChange,
  onCepAddress,
}: {
  address: DeliveryAddress;
  /** A Shopee order may go without a district: its field says so. */
  marketplace: string | null;
  errors: ForwardErrors;
  onChange: AddressChange;
  onCepAddress: (address: CepAddress) => void;
}) {
  const [editing, setEditing] = useState(() => !addressReady(address, marketplace));
  const hasErrors = ADDRESS_KEYS.some((key) => errors[key] !== undefined);
  if (editing || hasErrors) {
    return (
      <AddressFields
        address={address}
        neighborhoodOptional={marketplace === "shopee"}
        errors={errors}
        onChange={onChange}
        onCepAddress={onCepAddress}
      />
    );
  }
  return (
    <div className="space-y-3">
      <address className="rounded-2xl bg-muted p-4 text-base not-italic">
        {addressLines(address).map((line) => (
          <span key={line} className="block">
            {line}
          </span>
        ))}
      </address>
      <Button
        type="button"
        variant="outline"
        className="w-full sm:w-auto"
        onClick={() => setEditing(true)}
      >
        Corrigir endereço
      </Button>
    </div>
  );
}

function AddressFields({
  address,
  neighborhoodOptional,
  errors,
  onChange,
  onCepAddress,
}: {
  address: DeliveryAddress;
  neighborhoodOptional: boolean;
  errors: ForwardErrors;
  onChange: AddressChange;
  onCepAddress: (address: CepAddress) => void;
}) {
  const cep = useCepAutofill(onCepAddress);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {ADDRESS_KEYS.map((key) =>
        key === "state" ? (
          <StateSelectField
            key={key}
            value={address.state}
            error={errors.state ?? null}
            onChange={(value) => onChange("state", value)}
          />
        ) : (
          <Field
            key={key}
            id={`${FORWARD_FIELD_ID_PREFIX}${key}`}
            label={
              key === "neighborhood" && neighborhoodOptional
                ? "Bairro (opcional)"
                : ADDRESS_LABELS[key]
            }
            autoComplete="off"
            {...ADDRESS_INPUTS[key]}
            value={address[key]}
            error={errors[key] ?? null}
            hint={key === "postalCode" ? (cep.message ?? CEP_HINT) : null}
            onChange={(value) => {
              if (key === "postalCode") {
                const masked = formatCep(value);
                onChange(key, masked);
                void cep.lookUp(masked);
                return;
              }
              onChange(key, value);
            }}
          />
        ),
      )}
    </div>
  );
}

/** The state from the list, as in the profile: no guessing between "SP" and "São Paulo". */
function StateSelectField({
  value,
  error,
  onChange,
}: {
  value: string;
  error: string | null;
  onChange: (value: string) => void;
}) {
  const id = `${FORWARD_FIELD_ID_PREFIX}state`;
  return (
    <div className="grid gap-2">
      <StateField
        id={id}
        label={ADDRESS_LABELS.state}
        value={value.toUpperCase()}
        onChange={onChange}
      />
      {error === null ? null : (
        <span role="alert" className="text-sm text-destructive">
          {error}
        </span>
      )}
    </div>
  );
}
