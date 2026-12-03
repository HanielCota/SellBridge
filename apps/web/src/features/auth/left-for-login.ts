const LOGIN_PATH = "/login";

/**
 * Whether a navigation took the tab from another page to the login: the session ended (sign-out,
 * expiry, an ended support visit), so what the cache kept belongs to whoever was signed in and
 * must not show to the next person who signs in on this tab.
 */
export function leftForLogin(fromPathname: string | undefined, toPathname: string): boolean {
  if (fromPathname === undefined) {
    return false;
  }
  return toPathname === LOGIN_PATH && fromPathname !== LOGIN_PATH;
}
