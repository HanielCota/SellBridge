import { optionalParameter } from "@sellbridge/shared/schemas";
import { z } from "zod";

/** The customer record's sections, in tab order; the first is the overview. */
export const CUSTOMER_SECTIONS = ["geral", "lojas", "conta", "historico"] as const;
export type CustomerSection = (typeof CUSTOMER_SECTIONS)[number];

export const CUSTOMER_SECTION_LABELS: Record<CustomerSection, string> = {
  geral: "Visão geral",
  lojas: "Lojas",
  conta: "Conta",
  historico: "Histórico",
};

/** `?secao=` picks the open section; a missing or unknown value drops out of the address. */
export const customerRecordSearchSchema = z.object({
  secao: optionalParameter(z.enum(CUSTOMER_SECTIONS)),
});

/** The section to show: the asked one, otherwise the overview. */
export function openCustomerSection(asked: CustomerSection | undefined): CustomerSection {
  if (asked === undefined) return "geral";
  return asked;
}
