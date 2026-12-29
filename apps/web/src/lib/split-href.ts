/**
 * An app path with its query apart, as the router's `Link` needs it: given in one string, the
 * tab's `?perfil=` is glued to the last query value.
 */
export function splitHref(href: string): { to: string; search: Record<string, string> } {
  const url = new URL(href, "http://app.local");
  return { to: url.pathname, search: Object.fromEntries(url.searchParams) };
}
