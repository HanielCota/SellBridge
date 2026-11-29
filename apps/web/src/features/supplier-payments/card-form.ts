import { formatCnpj, isValidCnpj, phoneSchema } from "@sellbridge/shared/account-documents";
import { cepSchema } from "@sellbridge/shared/billing-address";
import { formatCpf, isValidCpf } from "@sellbridge/shared/cpf";
import { freeText } from "@sellbridge/shared/schemas";
import { z } from "zod";

/** Card numbers run from 13 (old Visa) to 19 digits. */
const CARD_NUMBER_MIN_DIGITS = 13;
const CARD_NUMBER_MAX_DIGITS = 19;
const HOLDER_NAME_MAX_LENGTH = 100;
const ADDRESS_NUMBER_MAX_LENGTH = 10;
const CPF_LENGTH = 11;
/** Cards are issued for at most a couple of decades: a later year is a typo. */
const MAX_YEARS_AHEAD = 20;

function digitsOf(text: string): string {
  return text.replaceAll(/\D/g, "");
}

/** The Luhn check every card number passes: catches a swapped or mistyped digit. */
export function passesLuhn(digits: string): boolean {
  let sum = 0;
  for (let index = 0; index < digits.length; index += 1) {
    const digit = Number(digits.charAt(digits.length - 1 - index));
    const doubled = index % 2 === 1 ? digit * 2 : digit;
    sum += doubled > 9 ? doubled - 9 : doubled;
  }
  return digits.length > 0 && sum % 10 === 0;
}

/** "1234 5678 9012 3456" as the person types: groups of four, digits only. */
export function maskCardNumber(text: string): string {
  return digitsOf(text)
    .slice(0, CARD_NUMBER_MAX_DIGITS)
    .replaceAll(/(\d{4})(?=\d)/g, "$1 ");
}

/** "05/31" as the person types. */
export function maskCardExpiry(text: string): string {
  const digits = digitsOf(text).slice(0, 4);
  return digits.length <= 2 ? digits : `${digits.slice(0, 2)}/${digits.slice(2)}`;
}

/** Letters and digits only, letters in upper case: a CNPJ may carry letters (IN RFB 2.229/2024). */
function documentCharactersOf(text: string): string {
  return text.toUpperCase().replaceAll(/[^0-9A-Z]/g, "");
}

/** Whether the text is a CPF or a CNPJ whose check digits match. */
export function isValidHolderDocument(text: string): boolean {
  const characters = documentCharactersOf(text);
  if (characters.length === CPF_LENGTH) {
    return isValidCpf(characters);
  }
  return isValidCnpj(characters);
}

/** "123.456.789-09" while it fits a CPF, "11.222.333/0001-81" once it is longer. */
export function maskHolderDocument(text: string): string {
  const characters = documentCharactersOf(text);
  if (characters.length <= CPF_LENGTH && /^\d*$/.test(characters)) {
    return formatCpf(characters);
  }
  return formatCnpj(characters);
}

/** Month and four-digit year from "MM/AA"; null when it is not a real month. */
export function parseCardExpiry(text: string): { month: string; year: string } | null {
  const match = /^(\d{2})\/?(\d{2})$/.exec(text.trim());
  if (match === null) {
    return null;
  }
  const month = Number(match[1]);
  if (month < 1 || month > 12) {
    return null;
  }
  return { month: match[1] ?? "", year: `20${match[2] ?? ""}` };
}

/** Whether the card still works this month, in Brasília time, and is not a typo far ahead. */
export function isExpiryValid(expiry: { month: string; year: string }, now: Date): boolean {
  const [currentYear, currentMonth] = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
  })
    .format(now)
    .split("-")
    .map(Number);
  if (currentYear === undefined || currentMonth === undefined) {
    return false;
  }
  const year = Number(expiry.year);
  const month = Number(expiry.month);
  if (year > currentYear + MAX_YEARS_AHEAD) {
    return false;
  }
  return year > currentYear || (year === currentYear && month >= currentMonth);
}

export const CARD_NUMBER_MESSAGE =
  "Confira o número do cartão: falta um número ou algum está trocado.";
export const CARD_EXPIRY_MESSAGE = "Use mês e ano do cartão, por exemplo 05/31.";
export const CARD_EXPIRED_MESSAGE = "Este cartão já venceu. Use outro cartão.";
export const CARD_CODE_MESSAGE = "O código tem 3 ou 4 números e fica no verso do cartão.";
export const CARD_NAME_MESSAGE = "Escreva o nome como está impresso no cartão.";
export const HOLDER_DOCUMENT_MESSAGE =
  "Confira o CPF (11 números) ou CNPJ (14 caracteres) do dono do cartão.";
export const ADDRESS_NUMBER_MESSAGE = "Informe o número do endereço ou s/n.";

/**
 * The card as typed on SellBridge's dialog, checked the same way on the screen and on the server.
 * Never stored or logged: the server only passes it on to the payment.
 */
export function cardFormSchema(now: () => Date = () => new Date()) {
  return z.object({
    number: z
      .string()
      .max(40)
      .transform(digitsOf)
      .refine(
        (digits) =>
          digits.length >= CARD_NUMBER_MIN_DIGITS &&
          digits.length <= CARD_NUMBER_MAX_DIGITS &&
          passesLuhn(digits),
        CARD_NUMBER_MESSAGE,
      ),
    holderName: freeText().trim().min(2, CARD_NAME_MESSAGE).max(HOLDER_NAME_MAX_LENGTH),
    expiry: z
      .string()
      .max(10)
      .transform((text, context) => {
        const parsed = parseCardExpiry(text);
        if (parsed === null) {
          context.addIssue({ code: "custom", message: CARD_EXPIRY_MESSAGE });
          return z.NEVER;
        }
        if (!isExpiryValid(parsed, now())) {
          context.addIssue({ code: "custom", message: CARD_EXPIRED_MESSAGE });
          return z.NEVER;
        }
        return parsed;
      }),
    securityCode: z
      .string()
      .max(10)
      .transform(digitsOf)
      .refine((digits) => digits.length === 3 || digits.length === 4, CARD_CODE_MESSAGE),
    // The bank checks the purchase against these; they come filled from the account's billing data.
    holderDocument: z
      .string()
      .max(30)
      .transform(documentCharactersOf)
      .refine(isValidHolderDocument, HOLDER_DOCUMENT_MESSAGE),
    phone: z.string().max(30).pipe(phoneSchema),
    cep: z.string().max(20).pipe(cepSchema),
    addressNumber: freeText()
      .trim()
      .min(1, ADDRESS_NUMBER_MESSAGE)
      .max(ADDRESS_NUMBER_MAX_LENGTH, ADDRESS_NUMBER_MESSAGE),
  });
}

/** The card owner's CPF or CNPJ, phone, CEP and address number as confirmed on the card form. */
export interface CardHolderContact {
  readonly holderDocument: string;
  readonly phone: string;
  readonly cep: string;
  readonly addressNumber: string;
}

export type CardFormInput = z.input<ReturnType<typeof cardFormSchema>>;
export type CardFormValues = z.output<ReturnType<typeof cardFormSchema>>;
