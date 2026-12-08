import { BRAZIL_TIME_ZONE } from "@sellbridge/shared/brazil-time";
import type {
  SellerReportCase,
  SellerReportCaseKind,
  StoreBreakdown,
  TopProduct,
} from "@sellbridge/database/repositories";
import { formatReportValue } from "@/features/report-kit/report-format";
import type {
  ReportBarItem,
  ReportCaseTab,
  ReportChart,
  ReportRule,
  ReportSplitRow,
} from "@/features/report-kit/report-model";
import type { SellerPeriodNumbers, SellerReportInput } from "./seller-report";

/** Bars of the store chart before the rest fold into "Outras lojas". */
export const STORE_BARS = 5;
const PRODUCT_BARS = 5;

const shortDate = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  timeZone: BRAZIL_TIME_ZONE,
});

/** Revenue per store, this period against the previous one; a store sold in either shows. */
function storeBars(
  current: readonly StoreBreakdown[],
  previous: readonly StoreBreakdown[],
): ReportBarItem[] {
  const ids = [...new Set([...current, ...previous].map((store) => store.storeConnectionId))];
  const items = ids.map((id) => {
    const now = current.find((store) => store.storeConnectionId === id);
    const before = previous.find((store) => store.storeConnectionId === id);
    return {
      label: now?.storeName ?? before?.storeName ?? "Loja",
      current: now?.revenueCents ?? 0,
      previous: before?.revenueCents ?? 0,
    };
  });
  const sorted = items.toSorted(
    (first, second) => second.current - first.current || second.previous - first.previous,
  );
  if (sorted.length <= STORE_BARS + 1) {
    return sorted;
  }
  const rest = sorted.slice(STORE_BARS);
  const others = {
    label: `Outras ${rest.length} lojas`,
    current: rest.reduce((total, item) => total + item.current, 0),
    previous: rest.reduce((total, item) => total + item.previous, 0),
  };
  return [...sorted.slice(0, STORE_BARS), others];
}

function productBars(
  current: readonly TopProduct[],
  previous: readonly TopProduct[],
): ReportBarItem[] {
  return current.slice(0, PRODUCT_BARS).map((product) => ({
    label: product.title,
    current: product.revenueCents,
    previous: previous.find((before) => before.title === product.title)?.revenueCents ?? 0,
    photo: { url: product.imageUrl, category: product.categoryName },
  }));
}

function lostDetail(cancelled: number, returned: number): string {
  const cancelledWords = cancelled === 1 ? "1 cancelado" : `${cancelled} cancelados`;
  const returnedWords = returned === 1 ? "1 devolvido" : `${returned} devolvidos`;
  return `${cancelledWords} e ${returnedWords}`;
}

function splitRow(label: string, period: SellerPeriodNumbers): ReportSplitRow {
  return {
    label,
    yesLabel: "Vendas",
    yes: period.summary.orders,
    noLabel: "Cancelados ou devolvidos",
    no: period.statuses.cancelled + period.statuses.returned,
    yesDetail: `${formatReportValue(period.summary.revenueCents, "cents")} em vendas`,
    noDetail: lostDetail(period.statuses.cancelled, period.statuses.returned),
  };
}

export function sellerReportCharts(input: SellerReportInput): ReportChart[] {
  const { current, previous } = input;
  const charts: ReportChart[] = [
    {
      kind: "grouped_bars",
      title: "Receita por loja",
      note: "Este período e o anterior, lado a lado.",
      format: "cents",
      items: storeBars(current.byStore, previous.byStore),
    },
    {
      kind: "trend",
      title: "Lucro mês a mês",
      note: "Últimos 6 meses; o mês em andamento conta até hoje.",
      format: "cents",
      target: null,
      points: input.trend.map((month) => ({
        month: month.month,
        value: month.orders === 0 ? null : month.profitCents,
      })),
    },
    {
      kind: "split",
      title: "Vendas e pedidos cancelados ou devolvidos",
      note: "Vendas contra cancelados e devolvidos; aguardando pagamento fica de fora.",
      rows: [splitRow("Este período", current), splitRow("Período anterior", previous)],
    },
    {
      kind: "calendar",
      title: "Vendas por dia",
      note: "Vendas e receita de cada dia do período.",
      fromDate: input.calendar.fromDate,
      toDate: input.calendar.toDate,
      days: input.calendar.days.map((day) => ({
        date: day.date,
        sales: day.orders,
        revenueCents: day.revenueCents,
      })),
    },
  ];
  if (current.topProducts.length === 0) {
    return charts;
  }
  return [
    ...charts,
    {
      kind: "grouped_bars",
      title: "Produtos mais vendidos",
      note: "Receita dos 5 produtos que mais venderam, com o período anterior.",
      format: "cents",
      items: productBars(current.topProducts, previous.topProducts),
    },
  ];
}

const CASE_TABS: { kind: SellerReportCaseKind; label: string }[] = [
  { kind: "cost_pending", label: "Sem custo informado" },
  { kind: "unpaid", label: "Aguardando pagamento" },
  { kind: "cancelled", label: "Cancelados" },
  { kind: "returned", label: "Devolvidos" },
  { kind: "undone_earlier", label: "De meses anteriores" },
];

/** "venda de 28/10 · cancelada em 03/11": why a sale of another month is on this one. */
function undoneEarlierMeta(order: SellerReportCase): string {
  const soldOn = shortDate.format(order.paidAt ?? order.orderedAt);
  const undone = order.status === "returned" ? "devolvida" : "cancelada";
  const undoneOn = order.reversedAt === null ? "" : ` em ${shortDate.format(order.reversedAt)}`;
  return `−${formatReportValue(order.totalCents, "cents")} · venda de ${soldOn} · ${undone}${undoneOn}`;
}

function caseOf(kind: SellerReportCaseKind, order: SellerReportCase) {
  const meta =
    kind === "undone_earlier"
      ? undoneEarlierMeta(order)
      : `${formatReportValue(order.totalCents, "cents")} · ${shortDate.format(order.orderedAt)}`;
  return {
    id: order.id,
    title: `Pedido ${order.externalOrderId}`,
    detail: order.storeName,
    meta,
    href: `/pedidos/${order.id}`,
  };
}

export function sellerReportCases(cases: SellerReportInput["cases"]): ReportCaseTab[] {
  return CASE_TABS.map(({ kind, label }) => ({
    key: kind,
    label,
    items: cases[kind].items.map((order) => caseOf(kind, order)),
    more: Math.max(0, cases[kind].total - cases[kind].items.length),
  }));
}

export function sellerReportRules(): ReportRule[] {
  return [
    {
      title: "Período e horário",
      text: "Cada venda conta no dia em que foi paga, no horário de Brasília: um pedido feito no fim de um mês e pago no começo do outro entra no mês do pagamento. Pedido ainda não pago aparece no dia em que foi feito, como aguardando pagamento. A comparação é com o mês anterior (num mês em andamento, os mesmos dias dele) ou, num intervalo escolhido, com os mesmos dias logo antes.",
    },
    {
      title: "Venda",
      text: "Pedido pago, enviado ou entregue. Aguardando pagamento, cancelado e devolvido não são venda: não entram na receita, no custo nem nas taxas.",
    },
    {
      title: "Lucro",
      text: "Receita menos o custo do fornecedor, a taxa do marketplace e os reembolsos, mais as comissões recebidas.",
    },
    {
      title: "Taxas",
      text: "A taxa do marketplace é a que ele informa no pedido, não uma estimativa. Se ele corrigir o valor depois, o mês em andamento acompanha; o mês fechado fica como foi guardado.",
    },
    {
      title: "Cancelamentos e reembolsos",
      text: 'Contam no mês em que aconteceram, como no extrato do Mercado Livre. Uma venda paga num mês e cancelada ou devolvida no outro fica como venda no mês do pagamento e sai da receita e do lucro do mês do cancelamento, na linha "Cancelados de meses anteriores". Um reembolso conta no mês em que foi feito. As comissões ficam no mês da venda.',
    },
    {
      title: "Sem custo informado",
      text: "Venda de um anúncio criado fora do SellBridge: a receita entra, mas a venda fica ainda sem lucro e sem margem até o custo ser informado.",
    },
    {
      title: "Mês fechado",
      text: "O mês fecha à meia-noite do dia 1º, no horário de Brasília. Depois disso os números dele não mudam mais: o que acontecer com uma venda antiga entra no mês em que aconteceu.",
    },
  ];
}
