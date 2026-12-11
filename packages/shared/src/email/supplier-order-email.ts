import { renderActionEmail, type RenderedEmail } from "./layout.ts";
import type { SendEmail } from "./mailer.ts";

const HOURS_PER_DAY = 24;

export interface SupplierOrderItem {
  title: string;
  sku: string;
  quantity: number;
}

/** What the supplier reads: the order, its items, both deadlines and where to act on it. */
export interface SupplierOrderEmailInput {
  externalOrderId: string;
  items: readonly SupplierOrderItem[];
  acceptWithinHours: number;
  dispatchWithinHours: number;
  /** The order in the supplier panel, or the order link for a supplier without a panel. */
  link: string;
  /** Whether the supplier works from its panel (then `link` is the panel address). */
  hasPanel: boolean;
}

/**
 * The order on the supplier panel's Pedidos screen, searched by its number. The router reads each
 * search value as JSON: a bare "20001234" would arrive as a number and the search would be dropped,
 * so the number goes as a JSON string, as the router writes it itself.
 */
export function supplierPanelOrderPath(externalOrderId: string): string {
  return `/fornecedor/painel/pedidos?query=${encodeURIComponent(JSON.stringify(externalOrderId))}`;
}

/** {@link supplierPanelOrderPath} as a full address, for e-mails. */
export function supplierPanelOrderUrl(externalOrderId: string, appUrl: string): string {
  return new URL(supplierPanelOrderPath(externalOrderId), appUrl).toString();
}

function inDays(hours: number): string {
  const days = hours / HOURS_PER_DAY;
  return `${days} ${days === 1 ? "dia" : "dias"}`;
}

function inHours(hours: number): string {
  return `${hours} ${hours === 1 ? "hora" : "horas"}`;
}

/** The dispatch time in days when it is a whole number of days ("2 dias"), in hours otherwise. */
function deadlineSentence(dispatchWithinHours: number): string {
  const format = dispatchWithinHours % HOURS_PER_DAY === 0 ? inDays : inHours;
  return `Prazo: despache em até ${format(dispatchWithinHours)}, contado a partir deste e-mail.`;
}

/** SellBridge accepts a paid, released order for the supplier: there is no accept to do. */
const AUTO_ACCEPT_SENTENCE =
  "Você não precisa aceitar: o SellBridge aceita por você todo pedido pago e liberado para envio.";

function itemLine(item: SupplierOrderItem): string {
  const sku = item.sku ? ` (${item.sku})` : "";
  return `${item.quantity} × ${item.title}${sku}`;
}

const PANEL_COPY = {
  where:
    "O endereço de entrega e o pedido completo estão no seu painel. Lá você imprime a etiqueta e informa o envio.",
  actionLabel: "Abrir no painel",
  footnote:
    "Este endereço foi cadastrado para receber os pedidos dos seus produtos no SellBridge. Entre com a conta do seu painel para ver o pedido.",
};

const LINK_COPY = {
  where:
    "O endereço de entrega está no link, junto com o pedido completo. Por ele você separa e informa o envio.",
  invite:
    'Os pedidos vão passar a ficar só no painel do fornecedor. Abra o pedido e toque em "Criar meu acesso ao painel" para ver todos num lugar só.',
  actionLabel: "Abrir o pedido",
  footnote:
    "Este endereço foi cadastrado para receber os pedidos dos seus produtos no SellBridge. O link vale por 30 dias.",
};

/**
 * The e-mail that hands an order to its supplier. It carries no buyer data: name and address
 * stay behind the panel sign-in or the link, which expires, instead of sitting in a mailbox for
 * good. Titles come from the marketplace and are escaped by the layout.
 */
export function supplierOrderEmail(order: SupplierOrderEmailInput, appUrl: string): RenderedEmail {
  const where = order.hasPanel ? [PANEL_COPY.where] : [LINK_COPY.where, LINK_COPY.invite];
  const copy = order.hasPanel ? PANEL_COPY : LINK_COPY;
  return renderActionEmail(
    {
      subject: `Novo pedido #${order.externalOrderId} para separar`,
      preview: "Abra o pedido para separar os itens e preparar o envio.",
      heading: `Pedido #${order.externalOrderId} para separar`,
      paragraphs: [
        "Uma loja que vende seus produtos pelo SellBridge recebeu este pedido:",
        ...order.items.map(itemLine),
        AUTO_ACCEPT_SENTENCE,
        deadlineSentence(order.dispatchWithinHours),
        ...where,
      ],
      actionLabel: copy.actionLabel,
      actionUrl: order.link,
      footnote: copy.footnote,
    },
    appUrl,
  );
}

/** One parcel of a forwarded order and where (if anywhere) its supplier takes e-mail. */
export interface SupplierRecipient extends Omit<SupplierOrderEmailInput, "link"> {
  shipmentId: string;
  contactEmail: string | null;
}

export interface EmailSupplierLinksInput {
  recipients: readonly SupplierRecipient[];
  /** The token of each parcel's supplier link, just issued by the forward. */
  links: readonly { shipmentId: string; token: string }[];
  appUrl: string;
  send: SendEmail;
  /** Records a failed e-mail (history note, log); the forward itself stands. */
  onFailure: (shipmentId: string, error: unknown) => Promise<void>;
}

/** The panel for a supplier with one, else the parcel's link; null when there is neither. */
function supplierLinkOf(
  recipient: SupplierRecipient,
  token: string | undefined,
  appUrl: string,
): string | null {
  if (recipient.hasPanel) {
    return supplierPanelOrderUrl(recipient.externalOrderId, appUrl);
  }
  if (token === undefined) {
    return null;
  }
  return new URL(`/fornecedor/pedido/${token}`, appUrl).toString();
}

/**
 * E-mails each supplier that has an order e-mail where to act on its parcel (its panel, or the
 * parcel's link when it has no panel), one parcel at a time, so one failing address never keeps
 * the others from going out. Returns the parcels whose e-mail was sent.
 */
export async function emailSupplierLinks(input: EmailSupplierLinksInput): Promise<Set<string>> {
  const tokens = new Map(input.links.map((link) => [link.shipmentId, link.token]));
  const emailed = new Set<string>();
  for (const recipient of input.recipients) {
    const link = supplierLinkOf(recipient, tokens.get(recipient.shipmentId), input.appUrl);
    if (recipient.contactEmail === null || link === null) {
      continue;
    }
    try {
      await input.send({
        to: recipient.contactEmail,
        ...supplierOrderEmail({ ...recipient, link }, input.appUrl),
      });
      emailed.add(recipient.shipmentId);
    } catch (error) {
      await input.onFailure(recipient.shipmentId, error);
    }
  }
  return emailed;
}
