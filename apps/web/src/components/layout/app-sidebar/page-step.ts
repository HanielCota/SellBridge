/**
 * Pages opened from inside a menu page (a button, a row) rather than from the menu: the last step
 * they add to its trail, so "Vendas › Pedidos" reads "Vendas › Pedidos › Conferir com leitor".
 * The first match wins, so the fixed addresses come before the open ones (a ticket's id).
 */
const PAGE_STEPS: readonly { pattern: RegExp; label: string }[] = [
  { pattern: /^\/fornecedor\/painel\/conferir$/u, label: "Conferir com leitor" },
  { pattern: /^\/suporte\/novo$/u, label: "Novo chamado" },
  { pattern: /^\/suporte\/revendedores\/relatorio$/u, label: "Relatório" },
  { pattern: /^\/fornecedor\/painel\/relatorio$/u, label: "Relatório" },
  { pattern: /^\/suporte\/conversas\/[^/]+$/u, label: "Conversa" },
  { pattern: /^\/suporte\/(?!revendedores$|fornecedores$)[^/]+$/u, label: "Chamado" },
];

/**
 * Pages kept out of the menu list (the rail foot): their trail starts with their own name, and
 * the pages under them add their step ("Suporte › Novo chamado").
 */
const FOOT_PAGE_LABELS: Readonly<Record<string, string>> = {
  "/configuracoes": "Configurações",
  "/perfil": "Perfil",
  "/suporte": "Suporte",
};

/** The step a page opened from a menu page adds to the trail, if it is one. */
export function pageStepOf(pathname: string): string | undefined {
  return PAGE_STEPS.find((step) => step.pattern.test(pathname))?.label;
}

/** The trail of a rail-foot page or a page under it; empty for any other address. */
export function footPageTrailOf(pathname: string): string[] {
  const root = Object.keys(FOOT_PAGE_LABELS).find(
    (page) => pathname === page || pathname.startsWith(`${page}/`),
  );
  if (root === undefined) return [];
  const label = FOOT_PAGE_LABELS[root];
  if (label === undefined) return [];
  const step = pageStepOf(pathname);
  return step === undefined ? [label] : [label, step];
}
