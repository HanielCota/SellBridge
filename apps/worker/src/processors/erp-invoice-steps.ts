import type { Database } from "@sellbridge/database";
import {
  BUYER_DOCUMENT_NOT_GIVEN_PROBLEM,
  BUYER_DOCUMENT_UNREADABLE_PROBLEM,
  ERP_NOTE_UNCONFIRMED_PROBLEM,
  claimHandIssuedErpInvoice,
  markShipmentInvoiceAuthorized,
  markShipmentInvoiceCancelled,
  markShipmentInvoiceSent,
  recordShipmentInvoiceProgress,
  scheduleShipmentInvoiceRetry,
  type ShipmentInvoiceWork,
} from "@sellbridge/database/repositories";
import { isRetryableError, type BuyerBilling } from "@sellbridge/marketplaces";
import type {
  BlingAddress,
  BlingClient,
  BlingInvoice,
  BlingNewContact,
  BlingSaleOrderItem,
} from "@sellbridge/marketplaces/bling";
import type { BillingAddress } from "@sellbridge/shared/billing-address";
import { blingCompanyProblem } from "@sellbridge/shared/bling-company";
import { brazilDay } from "@sellbridge/shared/brazil-time";
import type { SupplierFiscalProfile } from "@sellbridge/shared/supplier-fiscal";
import {
  blingInvoiceOutcome,
  INVOICE_STATUS_CHECK_IN_MS,
  invoiceCfopProblem,
  invoiceValueProblem,
  MAX_INVOICE_ATTEMPTS,
  nextInvoiceAttemptAt,
  refusedInvoiceReason,
  RESELLER_REGISTRATION_MISSING_PROBLEM,
  resellerInvoiceRecipient,
  resolveInvoiceItemTax,
  type InvoiceItemTax,
  type InvoiceRecipient,
  type InvoiceValueLine,
} from "@sellbridge/shared/supplier-invoice";
import { comparableName, searchNoteIssuedByHand } from "./erp-hand-issued-note.ts";

/** A stop the supplier must act on; `problem` says what to do, in their words. */
export class InvoiceStopError extends Error {
  readonly problem: string;
  constructor(problem: string) {
    super(`Invoice stopped: ${problem}`);
    this.name = "InvoiceStopError";
    this.problem = problem;
  }
}

export interface InvoiceStepDependencies {
  readonly database: Database;
  readonly client: BlingClient;
  readonly readBuyerBilling: (work: ShipmentInvoiceWork) => Promise<BuyerBilling | null>;
  readonly now?: () => Date;
}

interface PlannedLine {
  readonly line: ShipmentInvoiceWork["lines"][number];
  readonly tax: InvoiceItemTax;
}

/** Everything the ERP needs before the first call, or the stop that keeps it from starting. */
interface InvoicePlan {
  readonly recipient: InvoiceRecipient;
  readonly lines: readonly PlannedLine[];
}

const NO_FISCAL_PROFILE =
  "Preencha os dados fiscais da empresa em Marca (CNPJ, endereço e padrões da nota) e peça para tentar de novo.";
const STUCK_IN_BLING =
  "A nota ficou no Bling sem ir para a SEFAZ. Abra a nota no Bling e envie por lá.";
const NO_ANSWER_FROM_SEFAZ =
  "A SEFAZ não respondeu sobre esta nota depois de algumas horas. Veja a situação da nota no Bling e peça para tentar de novo.";

const SUPPLIER_OWN_BLING =
  "Em Painel do fornecedor › Importar produtos, conecte o Bling da sua empresa e peça para tentar de novo.";

/**
 * Stops before anything is made or sent in Bling when the connected account is not the company's
 * own: a Bling of another company issues real notes at SEFAZ in that company's name.
 *
 * @param whatToDo - Where the company connects its own Bling, appended to the reason.
 * @throws {InvoiceStopError} When Bling holds another CNPJ, or none, for the account.
 */
export async function stopUnlessOwnCompanyBling(
  client: BlingClient,
  companyCnpj: string,
  whatToDo: string,
): Promise<void> {
  const problem = blingCompanyProblem(await client.getCompanyCnpj(), companyCnpj);
  if (problem !== null) {
    throw new InvoiceStopError(`${problem} ${whatToDo}`);
  }
}

/** The supplier's side of `stopUnlessOwnCompanyBling`, against the CNPJ saved in Marca. */
export async function stopUnlessSupplierBling(
  dependencies: InvoiceStepDependencies,
  work: ShipmentInvoiceWork,
): Promise<void> {
  await stopUnlessOwnCompanyBling(
    dependencies.client,
    fiscalProfile(work).cnpj,
    SUPPLIER_OWN_BLING,
  );
}

export function now(dependencies: InvoiceStepDependencies): Date {
  return dependencies.now?.() ?? new Date();
}

/**
 * The supplier's fiscal profile. A direct note goes out whatever model the supplier chose: a
 * reseller who sells with a CPF stays on it in venda à ordem too (decision of 18/11/2026).
 */
export function fiscalProfile(work: ShipmentInvoiceWork): SupplierFiscalProfile {
  const profile = work.supplierFiscal;
  if (profile === null) {
    throw new InvoiceStopError(NO_FISCAL_PROFILE);
  }
  return profile;
}

/** A passing failure of the channel is retried; any other is a stop with its reason. */
export async function buyerBilling(
  dependencies: InvoiceStepDependencies,
  work: ShipmentInvoiceWork,
): Promise<BuyerBilling> {
  try {
    const billing = await dependencies.readBuyerBilling(work);
    if (billing === null) {
      throw new InvoiceStopError(BUYER_DOCUMENT_NOT_GIVEN_PROBLEM);
    }
    return billing;
  } catch (error) {
    if (error instanceof InvoiceStopError || isRetryableError(error)) {
      throw error;
    }
    throw new InvoiceStopError(BUYER_DOCUMENT_UNREADABLE_PROBLEM);
  }
}

/**
 * A line without the supplier's price would make a note worth nothing. The order keeps the price
 * of the day it was sold, so changing the product now does not fix it.
 *
 * @throws {InvoiceStopError} When a line's cost is zero, negative or not whole cents.
 */
function stopWithoutSupplierPrice(work: ShipmentInvoiceWork): void {
  const unpriced = work.lines.find(
    (line) => !Number.isSafeInteger(line.unitCostCents) || line.unitCostCents <= 0,
  );
  if (unpriced !== undefined) {
    throw new InvoiceStopError(
      `O pedido está sem o preço que você cobra do revendedor pelo produto ${unpriced.sku}, e a nota sairia sem valor. Emita esta nota direto no Bling, com o seu preço.`,
    );
  }
}

async function planInvoice(
  dependencies: InvoiceStepDependencies,
  work: ShipmentInvoiceWork,
): Promise<InvoicePlan> {
  const profile = fiscalProfile(work);
  if (work.lines.length === 0) {
    throw new InvoiceStopError("Este pedido não tem itens para a nota.");
  }
  stopWithoutSupplierPrice(work);
  const recipient = resellerRecipient(work);
  const lines = work.lines.map((line) => ({
    line,
    tax: resolveInvoiceItemTax({
      sku: line.sku,
      product: line.fiscal,
      defaults: profile.defaults,
      supplierState: profile.address.state,
      recipientState: recipient.address.state,
      // The reseller is a person (its CPF), so never an ICMS taxpayer.
      recipientPaysIcms: false,
    }),
  }));
  return { recipient, lines };
}

/**
 * The direct note is made out to the reseller, from its registration, never to the marketplace
 * buyer, whose CPF the channel may hide (decision of 14/12/2026). The buyer's address goes in the
 * sale order's notes, and the marketplace label takes the parcel there.
 *
 * @throws {InvoiceStopError} While the reseller's name, CPF or address is missing.
 */
function resellerRecipient(work: ShipmentInvoiceWork): InvoiceRecipient {
  const recipient = resellerInvoiceRecipient(work.reseller);
  if (recipient === null) {
    throw new InvoiceStopError(RESELLER_REGISTRATION_MISSING_PROBLEM);
  }
  return recipient;
}

function deliveryAddress(work: ShipmentInvoiceWork): BlingAddress {
  const { address } = work;
  return {
    street: address.street,
    number: address.number,
    complement: address.complement,
    neighborhood: address.neighborhood,
    city: address.city,
    state: address.state,
    postalCode: address.postalCode.replace(/\D/g, ""),
  };
}

function recipientName(work: ShipmentInvoiceWork, billing: BuyerBilling): string {
  return billing.name ?? work.address.recipient;
}

/** The note's contact in Bling: found by its CPF or CNPJ, with its address brought up to date, or made. */
async function ensureContactFor(
  dependencies: InvoiceStepDependencies,
  work: ShipmentInvoiceWork,
  contact: BlingNewContact,
): Promise<number> {
  if (work.erpContactId !== null) {
    return work.erpContactId;
  }
  const { client } = dependencies;
  const found = await client.findContactByDocument(contact.document);
  if (found !== null) {
    await client.updateContactAddress(found, contact.address);
  }
  const contactId = found ?? (await client.createContact(contact));
  await recordShipmentInvoiceProgress(dependencies.database, work.id, { erpContactId: contactId });
  return contactId;
}

/** The marketplace buyer at this parcel's address: the recipient of a venda à ordem remessa. */
export async function ensureContact(
  dependencies: InvoiceStepDependencies,
  work: ShipmentInvoiceWork,
  billing: BuyerBilling,
): Promise<number> {
  return ensureContactFor(dependencies, work, {
    name: recipientName(work, billing),
    personType: billing.documentType === "CPF" ? "F" : "J",
    document: billing.document,
    stateRegistration: billing.stateRegistration,
    address: deliveryAddress(work),
  });
}

function registrationAddress(address: BillingAddress): BlingAddress {
  return {
    street: address.street,
    number: address.number,
    complement: address.complement,
    neighborhood: address.neighborhood,
    city: address.city,
    state: address.state,
    postalCode: address.cep,
  };
}

async function ensureResellerContact(
  dependencies: InvoiceStepDependencies,
  work: ShipmentInvoiceWork,
  recipient: InvoiceRecipient,
): Promise<number> {
  return ensureContactFor(dependencies, work, {
    name: recipient.name,
    personType: "F",
    document: recipient.cpf,
    stateRegistration: null,
    address: registrationAddress(recipient.address),
  });
}

/** The note's text: the parcel goes to the buyer, while the note names the reseller. */
function deliveryNote(work: ShipmentInvoiceWork): string {
  const { address } = work;
  const complement = address.complement.trim() === "" ? "" : `, ${address.complement.trim()}`;
  return [
    `Venda ${work.externalOrderId}, enviada pelo SellBridge.`,
    `Entregar para: ${address.recipient}, ${address.street}, ${address.number}${complement},`,
    `${address.neighborhood}, ${address.city}/${address.state}, CEP ${address.postalCode}.`,
  ].join(" ");
}

/** A line of a sale order: what the note sells, at which price per unit, in cents. */
export interface OrderLine {
  readonly sku: string;
  readonly title: string;
  readonly quantity: number;
  readonly unit: string;
  readonly unitPriceCents: number;
}

/** Bling's product of each line, matched by SKU (Bling's `codigo`). */
export async function orderItems(
  client: BlingClient,
  lines: readonly OrderLine[],
): Promise<BlingSaleOrderItem[]> {
  const found = await client.findProductsByCodes(lines.map((line) => line.sku));
  const idBySku = new Map(
    found.flatMap((product) =>
      product.codigo == null ? [] : [[product.codigo, product.id] as const],
    ),
  );
  return lines.map((line) => {
    const productId = idBySku.get(line.sku);
    if (productId === undefined) {
      throw new InvoiceStopError(
        `O produto ${line.sku} não está no Bling. Cadastre no Bling com esse mesmo código e peça para tentar de novo.`,
      );
    }
    return {
      sku: line.sku,
      productId,
      description: line.title,
      unit: line.unit,
      quantity: line.quantity,
      unitPriceCents: line.unitPriceCents,
    };
  });
}

async function ensureSaleOrder(
  dependencies: InvoiceStepDependencies,
  work: ShipmentInvoiceWork,
  plan: InvoicePlan,
  contactId: number,
): Promise<number> {
  if (work.erpOrderId !== null) {
    return work.erpOrderId;
  }
  const { client } = dependencies;
  // An earlier attempt may have created it and stopped before saving its id.
  const found = await client.findSaleOrderByStoreNumber(work.externalOrderId);
  const orderId =
    found ??
    (await client.createSaleOrder({
      storeOrderNumber: work.externalOrderId,
      date: brazilDay(work.orderedAt),
      shippingDate: brazilDay(now(dependencies)),
      contact: { id: contactId, name: plan.recipient.name },
      items: await orderItems(
        client,
        plan.lines.map(({ line, tax }) => ({
          sku: line.sku,
          title: line.title,
          quantity: line.quantity,
          unit: tax.unit,
          // The note is the supplier's sale to the reseller, never the marketplace sale.
          unitPriceCents: line.unitCostCents,
        })),
      ),
      notes: deliveryNote(work),
    }));
  await recordShipmentInvoiceProgress(dependencies.database, work.id, { erpOrderId: orderId });
  return orderId;
}

async function ensureInvoice(
  dependencies: InvoiceStepDependencies,
  work: ShipmentInvoiceWork,
  plan: InvoicePlan,
): Promise<number> {
  if (work.erpInvoiceId !== null) {
    return work.erpInvoiceId;
  }
  const contactId = await ensureResellerContact(dependencies, work, plan.recipient);
  const orderId = await ensureSaleOrder(dependencies, work, plan, contactId);
  const { client } = dependencies;
  // A "gerar-nfe" whose answer was lost (timeout, restart) may have made the note already.
  const invoiceId =
    (await client.findSaleOrderInvoice(orderId)) ?? (await client.generateInvoice(orderId));
  await recordShipmentInvoiceProgress(dependencies.database, work.id, { erpInvoiceId: invoiceId });
  return invoiceId;
}

/**
 * SEFAZ has not answered a note already sent: ask again later, waiting longer each time (2 minutes
 * doubling, at most an hour), and stop after the last check, a few hours after sending.
 */
async function keepWaiting(
  dependencies: InvoiceStepDependencies,
  work: ShipmentInvoiceWork,
): Promise<void> {
  const checks = work.attempts + 1;
  if (checks >= MAX_INVOICE_ATTEMPTS) {
    throw new InvoiceStopError(NO_ANSWER_FROM_SEFAZ);
  }
  await scheduleShipmentInvoiceRetry(dependencies.database, {
    invoiceId: work.id,
    attempts: checks,
    retryAt: nextInvoiceAttemptAt(checks, now(dependencies)),
  });
}

/** Saves what Bling says of a note already handed over (or decided) by SEFAZ. */
export async function recordAnswer(
  dependencies: InvoiceStepDependencies,
  work: ShipmentInvoiceWork,
  invoice: BlingInvoice,
): Promise<void> {
  const { database } = dependencies;
  const outcome = blingInvoiceOutcome(invoice.situacao);
  if (outcome === "authorized") {
    await markShipmentInvoiceAuthorized(database, {
      invoiceId: work.id,
      number: invoice.number ?? "",
      series: invoice.series,
      accessKey: invoice.accessKey,
      danfeUrl: invoice.danfeUrl,
      authorizedAt: now(dependencies),
    });
    return;
  }
  if (outcome === "cancelled") {
    await markShipmentInvoiceCancelled(database, work.id);
    return;
  }
  if (outcome === "refused") {
    throw new InvoiceStopError(refusedInvoiceReason(invoice.situacao));
  }
  if (outcome === "editable") {
    throw new InvoiceStopError(STUCK_IN_BLING);
  }
  if (work.status === "sent") {
    await keepWaiting(dependencies, work);
    return;
  }
  await markShipmentInvoiceSent(database, {
    invoiceId: work.id,
    checkAt: new Date(now(dependencies).getTime() + INVOICE_STATUS_CHECK_IN_MS),
  });
}

/** The CFOP the settings ask for on the line of this SKU. */
export interface ExpectedCfop {
  readonly sku: string;
  readonly cfop: string;
}

/**
 * What the supplier reads when this parcel's note in Bling is still a draft made out to someone
 * else, like the buyer's drafts made before the note went to the reseller.
 */
export const DRAFT_FOR_SOMEONE_ELSE_PROBLEM =
  "No Bling, a nota deste pedido está em rascunho no nome de outra pessoa, de antes da mudança para o nome do revendedor. Apague no Bling esse rascunho e o pedido de venda deste pedido e toque em Tentar de novo.";

function requireResellerDocument(invoice: BlingInvoice, resellerCpf: string): void {
  if (invoice.recipientDocument?.replaceAll(/\D/g, "") === resellerCpf) {
    return;
  }
  if (blingInvoiceOutcome(invoice.situacao) === "editable") {
    throw new InvoiceStopError(DRAFT_FOR_SOMEONE_ELSE_PROBLEM);
  }
  throw new InvoiceStopError(
    "O CPF do destinatário da nota no Bling não confere com o cadastro do revendedor. Confira a nota no Bling antes de tentar de novo.",
  );
}

/** What a direct note's draft must also match before it goes out. */
interface DirectNoteCheck {
  readonly resellerCpf: string;
  readonly values: readonly InvoiceValueLine[];
}

function requireSupplierPrices(invoice: BlingInvoice, expected: readonly InvoiceValueLine[]): void {
  const problem = invoiceValueProblem(
    expected,
    invoice.lines.map((line) => ({
      sku: line.sku,
      quantity: line.quantity ?? null,
      unitPriceCents: line.unitPriceCents ?? null,
    })),
  );
  if (problem !== null) {
    throw new InvoiceStopError(problem);
  }
}

/**
 * Sends a note still being edited, once every line carries the CFOP the settings ask for and, on
 * a direct note, the supplier's price: a draft left by an earlier attempt may have another one.
 */
export async function sendWhenRight(
  dependencies: InvoiceStepDependencies,
  work: ShipmentInvoiceWork,
  expected: readonly ExpectedCfop[],
  { invoiceId, direct }: { invoiceId: number; direct?: DirectNoteCheck },
): Promise<void> {
  const invoice = await dependencies.client.getInvoice(invoiceId);
  if (direct !== undefined) {
    requireResellerDocument(invoice, direct.resellerCpf);
  }
  if (blingInvoiceOutcome(invoice.situacao) !== "editable") {
    await recordAnswer(dependencies, work, invoice);
    return;
  }
  if (direct !== undefined) {
    requireSupplierPrices(invoice, direct.values);
  }
  const cfopBySku = new Map(invoice.lines.map((line) => [line.sku, line.cfop]));
  const problem = invoiceCfopProblem(
    expected.map((line) => ({
      sku: line.sku,
      expectedCfop: line.cfop,
      actualCfop: cfopBySku.get(line.sku) ?? null,
    })),
  );
  if (problem !== null) {
    throw new InvoiceStopError(problem);
  }
  await dependencies.client.sendInvoice(invoiceId);
  await markShipmentInvoiceSent(dependencies.database, {
    invoiceId: work.id,
    checkAt: new Date(now(dependencies).getTime() + INVOICE_STATUS_CHECK_IN_MS),
  });
}

/**
 * Takes the note one step further: a queued note gets its contact, sale order and NF-e in Bling
 * (each id saved as it comes, so a retry goes on from there) and goes to SEFAZ; a sent note gets
 * SEFAZ's answer.
 *
 * @throws {InvoiceStopError} When the supplier must act; other errors come from Bling or the
 * sales channel and are retried or stopped by the caller.
 */
export async function advanceInvoice(
  dependencies: InvoiceStepDependencies,
  work: ShipmentInvoiceWork,
): Promise<void> {
  if (work.status === "sent" && work.erpInvoiceId !== null) {
    await recordAnswer(dependencies, work, await dependencies.client.getInvoice(work.erpInvoiceId));
    return;
  }
  const plan = await planInvoice(dependencies, work);
  await stopUnlessSupplierBling(dependencies, work);
  if (await tookOverNoteIssuedByHand(dependencies, work, plan.recipient)) {
    return;
  }
  const invoiceId = await ensureInvoice(dependencies, work, plan);
  const expected = plan.lines.map(({ line, tax }) => ({ sku: line.sku, cfop: tax.cfop }));
  const values = plan.lines.map(({ line }) => ({
    sku: line.sku,
    quantity: line.quantity,
    unitPriceCents: line.unitCostCents,
  }));
  await sendWhenRight(dependencies, work, expected, {
    invoiceId,
    direct: { resellerCpf: plan.recipient.cpf, values },
  });
}

/**
 * A note that went to SEFAZ and counts: not cancelled nor refused. A draft is left to the usual
 * steps, which find it through the parcel's sale order and check whom it is made out to.
 */
function isStandingNote(situacao: number): boolean {
  const outcome = blingInvoiceOutcome(situacao);
  return outcome !== "editable" && outcome !== "cancelled" && outcome !== "refused";
}

/**
 * What the supplier reads when its Bling has a note of this order that did not go to SEFAZ, or
 * that SEFAZ refused: issuing another would make two once that one goes out.
 */
export const UNSENT_NOTE_IN_ERP_PROBLEM =
  "Você tem no Bling uma nota deste pedido que não foi enviada ou foi recusada. Envie ou corrija essa nota pelo Bling, ou apague, e toque em Tentar de novo.";
const SEVERAL_STANDING_NOTES_PROBLEM =
  "Há mais de uma nota ativa para este pedido no Bling. Confira as notas antes de tentar de novo.";

/** What Shopee puts as the recipient when it hides the buyer's name (as the orders reader does). */
const HIDDEN_SHOPEE_BUYER_NAME = comparableName("Comprador Shopee");

function isRealName(name: string | null): name is string {
  if (name === null) {
    return false;
  }
  const comparable = comparableName(name);
  return comparable !== "" && !comparable.includes("*") && comparable !== HIDDEN_SHOPEE_BUYER_NAME;
}

/** The buyer's names on this order, as the sales channel sent it and as on the label, if real. */
function buyerNames(work: ShipmentInvoiceWork): string[] {
  return [work.buyerName, work.address.recipient].filter(isRealName);
}

/** Whether the sales channel sent the buyer's name; Shopee hides it from shops of CPF sellers. */
function isBuyerNameKnown(work: ShipmentInvoiceWork): boolean {
  return isRealName(work.buyerName);
}

/**
 * An old note issued by hand may name the buyer, as notes did before 14/12/2026, with a CPF the
 * SellBridge never had; when the channel hid the buyer's name it may name whoever the label
 * showed. A note naming the reseller must carry the reseller's CPF.
 */
function requireOldNoteRecipient(
  invoice: BlingInvoice,
  work: ShipmentInvoiceWork,
  recipient: InvoiceRecipient,
): void {
  const noteName = comparableName(invoice.recipientName ?? "");
  const namesBuyer = noteName !== "" && buyerNames(work).map(comparableName).includes(noteName);
  const namesReseller = noteName === comparableName(recipient.name);
  const fromLabel = !isBuyerNameKnown(work) && !namesReseller;
  if (namesBuyer || fromLabel) {
    return;
  }
  requireResellerDocument(invoice, recipient.cpf);
}

/**
 * Before the first step of a note stopped for the buyer's missing CPF, looks in Bling for a note
 * of this order the supplier may have issued by hand, and follows it instead of issuing a second.
 * Returns whether it took one over.
 *
 * @throws {InvoiceStopError} When Bling has an unsent or refused note of the order, several
 * standing ones, or too many notes to check.
 */
async function tookOverNoteIssuedByHand(
  dependencies: InvoiceStepDependencies,
  work: ShipmentInvoiceWork,
  recipient: InvoiceRecipient,
): Promise<boolean> {
  const beforeFirstStep = work.erpOrderId === null && work.erpInvoiceId === null;
  const mayHaveOne = work.checkErpBeforeIssuing && beforeFirstStep;
  if (!mayHaveOne) {
    return false;
  }
  if (await takeOverStandingNote(dependencies, work, recipient)) {
    return true;
  }
  return takeOverMatchingNote(dependencies, work, recipient);
}

async function takeOverStandingNote(
  dependencies: InvoiceStepDependencies,
  work: ShipmentInvoiceWork,
  recipient: InvoiceRecipient,
): Promise<boolean> {
  const { client } = dependencies;
  const notes = await client.findStoreOrderInvoices(work.externalOrderId);
  const standingNotes = notes.filter((note) => isStandingNote(note.situacao));
  if (standingNotes.length > 1) {
    throw new InvoiceStopError(SEVERAL_STANDING_NOTES_PROBLEM);
  }
  const [standing] = standingNotes;
  if (standing === undefined) {
    return false;
  }
  const invoice = await client.getInvoice(standing.id);
  requireOldNoteRecipient(invoice, work, recipient);
  await followNote(dependencies, work, standing.id, invoice);
  return true;
}

async function takeOverMatchingNote(
  dependencies: InvoiceStepDependencies,
  work: ShipmentInvoiceWork,
  recipient: InvoiceRecipient,
): Promise<boolean> {
  const found = await searchNoteIssuedByHand({
    database: dependencies.database,
    client: dependencies.client,
    work,
    names: [...buyerNames(work), recipient.name],
    buyerNameKnown: isBuyerNameKnown(work),
  });
  if (found.kind === "none") {
    return false;
  }
  if (found.kind === "standing") {
    requireOldNoteRecipient(found.invoice, work, recipient);
    await followNote(dependencies, work, found.invoiceId, found.invoice);
    return true;
  }
  if (found.kind === "unsent") {
    throw new InvoiceStopError(UNSENT_NOTE_IN_ERP_PROBLEM);
  }
  if (found.kind === "several_standing") {
    throw new InvoiceStopError(SEVERAL_STANDING_NOTES_PROBLEM);
  }
  throw new InvoiceStopError(ERP_NOTE_UNCONFIRMED_PROBLEM);
}

async function followNote(
  dependencies: InvoiceStepDependencies,
  work: ShipmentInvoiceWork,
  invoiceId: number,
  invoice: BlingInvoice,
): Promise<void> {
  const claimed = await claimHandIssuedErpInvoice(dependencies.database, {
    supplierId: work.supplierId,
    invoiceId: work.id,
    erpInvoiceId: invoiceId,
    checkAt: new Date(now(dependencies).getTime() + INVOICE_STATUS_CHECK_IN_MS),
  });
  if (!claimed) {
    throw new InvoiceStopError(
      "A nota do Bling já está vinculada a outro pedido ou o vínculo mudou. Confira a nota no Bling antes de tentar de novo.",
    );
  }
  await recordAnswer(dependencies, work, invoice);
}
