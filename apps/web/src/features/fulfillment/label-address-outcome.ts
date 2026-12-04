import type { LabelAddress } from "./shipping-label";

/** Fields the forward form needs before it can send: a label missing any of them is flagged. */
const REQUIRED_FIELDS = [
  "street",
  "number",
  "neighborhood",
  "city",
  "state",
  "postalCode",
] as const;

/** What a label gave: whether it filled anything, and the sentence that tells the reseller. */
export function labelAddressOutcome(address: LabelAddress): {
  filled: boolean;
  complete: boolean;
  message: string;
} {
  if (Object.keys(address).length === 0) {
    return {
      filled: false,
      complete: false,
      message: "Não encontramos o endereço nesta etiqueta. Digite o endereço nas próximas etapas.",
    };
  }
  const missing = REQUIRED_FIELDS.filter((key) => address[key] === undefined);
  if (missing.length > 0) {
    return {
      filled: true,
      complete: false,
      message:
        "Parte do endereço não estava na etiqueta. Complete o que faltar nas próximas etapas.",
    };
  }
  return {
    filled: true,
    complete: true,
    message: "Etiqueta lida: destinatário e endereço preenchidos. Confira nas próximas etapas.",
  };
}
