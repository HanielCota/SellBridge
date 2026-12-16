import type { ProfileKind } from "@sellbridge/shared/profile-kind";
import { hasStaffPermission, type StaffPermission } from "@sellbridge/shared/staff-access";
import type { LinkProps } from "@tanstack/react-router";

/** Counters shown next to a tab when something there needs attention. */
export type NavBadge =
  | "buyerQuestions"
  | "storeMessages"
  | "supplierOrders"
  | "failedListings"
  | "openTickets"
  | "parcelAlerts"
  | "staffParcelAlerts"
  | "moneyProblems"
  | "supportReplies";

export interface NavItem {
  label: string;
  to: NonNullable<LinkProps["to"]>;
  badge?: NavBadge;
  /** Other sections that live under this tab (e.g. supplier pages under Catálogo). */
  also?: string[];
  /** Team tabs only show to roles allowed to use them. */
  permission?: StaffPermission;
  /** Active only on this exact path (a home tab whose sections are tabs of their own). */
  exact?: boolean;
  /** The sidebar heading the item sits under; items without one open the list. */
  group?: string;
  /** Shown only while this switch is on (`AppSession.buyerQuestionsEnabled`). */
  feature?: "buyerQuestions";
}

/** Items in a row under the same sidebar heading; `heading` is null for the ungrouped start. */
export interface NavGroup {
  heading: string | null;
  items: NavItem[];
}

export const NAV_ITEMS: NavItem[] = [
  { label: "Visão geral", to: "/dashboard" },
  // Resellers did not find the supplier list while it lived only under Catálogo.
  { label: "Fornecedores", to: "/fornecedores", group: "Vender" },
  { label: "Catálogo", to: "/catalogo", group: "Vender" },
  { label: "Publicações", to: "/publicacoes", badge: "failedListings", group: "Vender" },
  { label: "Pedidos", to: "/pedidos", badge: "parcelAlerts", group: "Vender" },
  {
    label: "Perguntas",
    to: "/perguntas",
    badge: "buyerQuestions",
    group: "Vender",
    feature: "buyerQuestions",
  },
  { label: "Financeiro", to: "/financeiro", group: "Dinheiro" },
  { label: "Lojas", to: "/lojas", group: "Lojas" },
  // The marketplace connections sat only in the account menu, where resellers did not find them.
  { label: "Integrações", to: "/integracoes", group: "Lojas" },
];

/**
 * The supplier profile's items, in the order of the day (item 38): the overview, the orders, then
 * the catalog. The spreadsheet import is an item of its own: as a button inside Produtos, a
 * supplier looked for it in the menu and did not find it.
 */
export const SUPPLIER_NAV_ITEMS: NavItem[] = [
  { label: "Início", to: "/fornecedor/painel", exact: true },
  {
    label: "Pedidos",
    to: "/fornecedor/painel/pedidos",
    badge: "supplierOrders",
    group: "Vendas",
    // The barcode check opens from its page: the tab stays lit there.
    also: ["/fornecedor/painel/conferir"],
  },
  { label: "Vendas", to: "/fornecedor/painel/vendas", group: "Vendas" },
  {
    label: "Mensagens",
    to: "/suporte/revendedores",
    badge: "storeMessages",
    group: "Vendas",
    // Its page has a SellBridge tab (support): the tab stays lit on both.
    also: ["/suporte"],
  },
  { label: "Recebimentos", to: "/fornecedor/painel/recebimentos", group: "Vendas" },
  { label: "Extrato", to: "/fornecedor/painel/extrato", group: "Vendas" },
  { label: "Produtos", to: "/fornecedor/painel/produtos", group: "Catálogo" },
  { label: "Importar planilha", to: "/fornecedor/painel/importar", group: "Catálogo" },
  {
    label: "Desempenho",
    to: "/fornecedor/painel/desempenho",
    also: ["/fornecedor/painel/relatorio"],
    group: "Catálogo",
  },
  { label: "Regras de ouro", to: "/fornecedor/painel/regras", group: "Catálogo" },
];

/**
 * The team's items. Contas comes first because switching team mode on lands on the first page
 * the role may open (`teamEntryPage`), and for admins that stays the product management.
 */
export const ADMIN_NAV_ITEMS: NavItem[] = [
  {
    label: "Produtos",
    to: "/admin/products",
    permission: "customers.manage",
    group: "Contas",
  },
  { label: "Clientes", to: "/admin/clientes", permission: "customers.manage", group: "Contas" },
  {
    label: "Fornecedores",
    to: "/admin/fornecedores",
    permission: "customers.manage",
    group: "Contas",
  },
  {
    label: "Chamados",
    to: "/admin/chamados",
    badge: "openTickets",
    permission: "support.answer",
    group: "Atendimento",
  },
  {
    // Short: "Desempenho do suporte" (the page title) is cut in the sidebar.
    label: "Desempenho",
    to: "/admin/chamados/metricas",
    // The support report is the fourth entry of this item's submenu.
    also: ["/admin/relatorio"],
    permission: "support.metrics",
    group: "Atendimento",
  },
  // Every customer's parcels, late and problem ones counted: "cadê meu pedido?" starts here.
  {
    label: "Envios",
    to: "/admin/envios",
    badge: "staffParcelAlerts",
    permission: "shipments.view",
    group: "Atendimento",
  },
  // Errors the site and the worker logged, for whoever fixes them. First in its group, counted,
  // and the group before Moderação: the refunds the team owes live here, and at 1366px the last
  // tabs of the strip are hidden.
  {
    label: "Problemas",
    to: "/admin/problemas",
    badge: "moneyProblems",
    permission: "audit.view",
    group: "Equipe",
  },
  // SellBridge's fee on supplier payments is money: admins only.
  {
    label: "Configurações",
    to: "/admin/configuracoes",
    permission: "settings.manage",
    group: "Equipe",
  },
  // The team's AI-assistant keys; each key reads only what its creator may see here.
  {
    label: "Assistentes de IA",
    to: "/admin/assistentes-ia",
    permission: "audit.view",
    group: "Equipe",
  },
  // SellBridge's link with Shopee and Mercado Livre and every customer's store, next to the errors.
  { label: "Conexões", to: "/admin/conexoes", permission: "audit.view", group: "Equipe" },
  // SellBridge's own money (plans and the 4%) and its subscribers: admins only.
  {
    label: "Receita do SellBridge",
    to: "/admin/conferencia-taxa",
    permission: "settings.manage",
    group: "Equipe",
  },
  // What AI descriptions and photos cost per reseller: admins only, behind the tab password.
  { label: "Custos de IA", to: "/admin/custos-ia", permission: "settings.manage", group: "Equipe" },
  // What changed in SellBridge, read from the entry files each PR adds: admins only.
  { label: "Novidades", to: "/admin/novidades", permission: "settings.manage", group: "Equipe" },
  {
    label: "Acessos da equipe",
    to: "/admin/equipe",
    permission: "customers.manage",
    group: "Equipe",
  },
  { label: "Auditoria", to: "/admin/auditoria", permission: "audit.view", group: "Equipe" },
  // Review comments sit next to the suppliers they talk about, for moderation (admin, supervisor).
  {
    label: "Avaliações",
    to: "/admin/avaliacoes",
    permission: "reviews.moderate",
    group: "Moderação",
  },
];

/** Only for accounts in DEVELOPER_EMAILS; nobody else gets the tab or the page. */
export const DEVELOPER_NAV_ITEM: NavItem = {
  label: "Desenvolvedor",
  to: "/desenvolvedor",
  group: "Equipe",
};

/** The team tabs the role may use, plus the developer tab for listed developers only. */
export function teamNavItems(role: string, isDeveloper: boolean): NavItem[] {
  const staffItems = ADMIN_NAV_ITEMS.filter(
    (item) => item.permission === undefined || hasStaffPermission(role, item.permission),
  );
  return isDeveloper ? [...staffItems, DEVELOPER_NAV_ITEM] : staffItems;
}

/** Support sits at the foot of the menu for every profile, under its own pages. */
export const SUPPORT_NAV_ITEM: NavItem = {
  label: "Suporte",
  to: "/suporte",
  badge: "supportReplies",
};

/**
 * The foot of the menu: support, then the account's own page, apart from the day-to-day work
 * above. "Meu perfil" lives in the profile card's menu under them.
 */
export const ACCOUNT_NAV_ITEMS: Readonly<Record<ProfileKind, readonly NavItem[]>> = {
  seller: [SUPPORT_NAV_ITEM, { label: "Assinatura", to: "/assinatura" }],
  supplier: [SUPPORT_NAV_ITEM, { label: "Marca", to: "/fornecedor/painel/marca" }],
};

/** The items whose page is switched on (`NavItem.feature`). */
export function switchedOnItems(
  items: readonly NavItem[],
  buyerQuestionsEnabled: boolean,
): NavItem[] {
  return items.filter((item) => item.feature === undefined || buyerQuestionsEnabled);
}

/** Splits the items into runs under the same heading, keeping their order. */
export function navGroups(items: readonly NavItem[]): NavGroup[] {
  const groups: NavGroup[] = [];
  for (const item of items) {
    const heading = item.group ?? null;
    const last = groups.at(-1);
    if (last !== undefined && last.heading === heading) {
      last.items.push(item);
      continue;
    }
    groups.push({ heading, items: [item] });
  }
  return groups;
}

export const BADGE_DESCRIPTIONS: Record<NavBadge, (count: number) => string> = {
  buyerQuestions: (count) =>
    `${count} ${count === 1 ? "pergunta de comprador esperando resposta" : "perguntas de compradores esperando resposta"}`,
  failedListings: (count) =>
    `${count} ${count === 1 ? "publicação com erro" : "publicações com erro"}`,
  openTickets: (count) => `${count} ${count === 1 ? "chamado aberto" : "chamados abertos"}`,
  parcelAlerts: (count) =>
    `${count} ${count === 1 ? "pacote atrasado ou com problema" : "pacotes atrasados ou com problema"}`,
  staffParcelAlerts: (count) =>
    `${count} ${count === 1 ? "envio atrasado ou com problema" : "envios atrasados ou com problema"}`,
  moneyProblems: (count) =>
    `${count} ${count === 1 ? "devolução ou pagamento esperando a equipe" : "devoluções ou pagamentos esperando a equipe"}`,
  storeMessages: (count) =>
    `${count} ${count === 1 ? "conversa de loja sem ler" : "conversas de lojas sem ler"}`,
  supportReplies: (count) =>
    `${count} ${count === 1 ? "chamado com resposta nova" : "chamados com resposta nova"}`,
  supplierOrders: (count) =>
    `${count} ${count === 1 ? "pedido para aceitar, atrasado ou com problema" : "pedidos para aceitar, atrasados ou com problema"}`,
};

export function isActivePath(pathname: string, target: string): boolean {
  return pathname === target || pathname.startsWith(`${target}/`);
}

function matchesItem(item: NavItem, pathname: string): boolean {
  if (item.exact === true) {
    return pathname === item.to;
  }
  return [item.to, ...(item.also ?? [])].some((target) => isActivePath(pathname, target));
}

/**
 * The one tab to light for this page. "Suporte" also matches "/suporte/revendedores", so the
 * longest matching route wins and the supplier's "Mensagens" tab is lit alone.
 */
export function activeNavItemTo(items: readonly NavItem[], pathname: string): NavItem["to"] | null {
  const matches = items.filter((item) => matchesItem(item, pathname));
  const mostSpecific = matches.toSorted((first, second) => second.to.length - first.to.length)[0];
  if (mostSpecific === undefined) {
    return null;
  }
  return mostSpecific.to;
}
