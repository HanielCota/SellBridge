import { ACCOUNT_NAV_ITEMS, type NavItem } from "@/features/navigation/nav-items";
import type { ProfileKind } from "@sellbridge/shared/profile-kind";

/**
 * The sidebar's order and groups, by route. One rule for every area: the home page alone on top,
 * then the day-to-day work ("Vendas", "Atendimento") before setup and money. Few groups, so the
 * list scans in one pass; anything not listed keeps its place at the end of its area.
 */
interface Placement {
  readonly group: string | undefined;
}

const SELLER_LAYOUT: ReadonlyMap<NavItem["to"], Placement> = new Map<NavItem["to"], Placement>([
  ["/dashboard", { group: undefined }],
  ["/pedidos", { group: "Vendas" }],
  ["/publicacoes", { group: "Vendas" }],
  ["/catalogo", { group: "Vendas" }],
  ["/fornecedores", { group: "Vendas" }],
  ["/perguntas", { group: "Vendas" }],
  ["/lojas", { group: "Gestão" }],
  ["/integracoes", { group: "Gestão" }],
  ["/financeiro", { group: "Gestão" }],
  ["/assinatura", { group: "Gestão" }],
]);

const SUPPLIER_LAYOUT: ReadonlyMap<NavItem["to"], Placement> = new Map<NavItem["to"], Placement>([
  ["/fornecedor/painel", { group: undefined }],
  ["/fornecedor/painel/pedidos", { group: "Vendas" }],
  ["/fornecedor/painel/vendas", { group: "Vendas" }],
  ["/suporte/revendedores", { group: "Vendas" }],
  ["/fornecedor/painel/recebimentos", { group: "Vendas" }],
  ["/fornecedor/painel/extrato", { group: "Vendas" }],
  ["/fornecedor/painel/produtos", { group: "Catálogo" }],
  ["/fornecedor/painel/importar", { group: "Catálogo" }],
  ["/fornecedor/painel/desempenho", { group: "Catálogo" }],
  ["/fornecedor/painel/regras", { group: "Catálogo" }],
  ["/fornecedor/painel/marca", { group: "Catálogo" }],
]);

const TEAM_LAYOUT: ReadonlyMap<NavItem["to"], Placement> = new Map<NavItem["to"], Placement>([
  ["/admin/chamados", { group: "Atendimento" }],
  ["/admin/chamados/metricas", { group: "Atendimento" }],
  ["/admin/envios", { group: "Atendimento" }],
  ["/admin/avaliacoes", { group: "Atendimento" }],
  ["/admin/clientes", { group: "Contas" }],
  ["/admin/fornecedores", { group: "Contas" }],
  ["/admin/products", { group: "Contas" }],
  ["/admin/problemas", { group: "Sistema" }],
  ["/admin/equipe", { group: "Sistema" }],
  ["/admin/auditoria", { group: "Sistema" }],
  ["/admin/configuracoes", { group: "Sistema" }],
  ["/admin/assistentes-ia", { group: "Sistema" }],
  ["/admin/conferencia-taxa", { group: "Sistema" }],
  ["/admin/custos-ia", { group: "Sistema" }],
  ["/admin/novidades", { group: "Sistema" }],
  ["/desenvolvedor", { group: "Sistema" }],
]);

function arrange(
  items: readonly NavItem[],
  layout: ReadonlyMap<NavItem["to"], Placement>,
  fallbackGroup: string,
): NavItem[] {
  const order = [...layout.keys()];
  const rank = (item: NavItem) => {
    const index = order.indexOf(item.to);
    return index === -1 ? order.length : index;
  };
  return items
    .map((item): NavItem => {
      const placement = layout.get(item.to);
      const { group: _previous, ...rest } = item;
      const group = placement === undefined ? fallbackGroup : placement.group;
      return group === undefined ? rest : { ...rest, group };
    })
    .toSorted((first, second) => rank(first) - rank(second));
}

/** The team's pages: support first, then the accounts, then the running of the system. */
export function groupTeamItems(items: readonly NavItem[]): NavItem[] {
  return arrange(items, TEAM_LAYOUT, "Sistema");
}

/** A profile's pages plus its account pages (plan, brand); support is the corner bubble. */
export function businessItems(kind: ProfileKind, items: readonly NavItem[]): NavItem[] {
  const accountItems = ACCOUNT_NAV_ITEMS[kind].filter((item) => item.to !== "/suporte");
  const all = [...items, ...accountItems];
  if (kind === "supplier") return arrange(all, SUPPLIER_LAYOUT, "Catálogo");
  return arrange(all, SELLER_LAYOUT, "Gestão");
}

/** A page inside a sidebar item: its own route, or a view of the item's page (`?view=`). */
export interface SubItem {
  label: string;
  to: NavItem["to"];
  /** The view this entry opens; absent for a route of its own. */
  search?: Readonly<Record<string, string>>;
}

/**
 * Pages that used to be tabs inside a screen, listed under their item in the sidebar instead.
 * The first entry of a group of views is the page's default view.
 */
export const SUBMENUS: Readonly<Partial<Record<NavItem["to"], readonly SubItem[]>>> = {
  "/pedidos": [
    { label: "Envio", to: "/pedidos", search: { view: "operations" } },
    { label: "Avaliações", to: "/pedidos", search: { view: "reviews" } },
    { label: "Rastreio", to: "/pedidos", search: { view: "tracking" } },
  ],
  "/financeiro": [
    { label: "Resumo", to: "/financeiro" },
    { label: "Extrato", to: "/financeiro/extrato" },
    { label: "Relatório de vendas", to: "/financeiro/relatorio" },
  ],
  "/admin/clientes": [
    { label: "Lista", to: "/admin/clientes", search: { view: "list" } },
    { label: "Pendências", to: "/admin/clientes", search: { view: "issues" } },
    { label: "Jornada", to: "/admin/clientes", search: { view: "journey" } },
  ],
  "/admin/chamados/metricas": [
    { label: "Visão geral", to: "/admin/chamados/metricas", search: { secao: "geral" } },
    { label: "Equipe", to: "/admin/chamados/metricas", search: { secao: "equipe" } },
    { label: "Assuntos", to: "/admin/chamados/metricas", search: { secao: "assuntos" } },
    { label: "Relatório", to: "/admin/relatorio" },
  ],
};

/**
 * Whether the page open now is this entry: same route and, for a view, the same view (the first
 * view of its group when the address names none).
 */
export function isSubItemActive(
  entry: SubItem,
  siblings: readonly SubItem[],
  location: { pathname: string; search: ReadonlyMap<string, string> },
): boolean {
  if (location.pathname !== entry.to) return false;
  const views = entry.search;
  if (views === undefined) return true;
  const defaults = siblings[0]?.search ?? {};
  return Object.entries(views).every(
    ([key, value]) => (location.search.get(key) ?? defaults[key]) === value,
  );
}
