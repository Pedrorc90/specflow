const KEY = 'telar.token';

/**
 * `telar open` leaves `#token=…[&route=…]`. Returns the token and the route to show instead, so it
 * does not stay in the address bar; undefined when the fragment is an ordinary route.
 */
export function parseOpenFragment(hash: string): { token: string; route: string } | undefined {
  if (!hash.startsWith('#token=')) return undefined;
  const params = new URLSearchParams(hash.slice(1));
  const token = params.get('token');
  return token ? { token, route: params.get('route') ?? '/' } : undefined;
}

/** The token of this tab, kept only in its sessionStorage. Must run before the router reads the URL. */
export function takeToken(): string | undefined {
  const opened = parseOpenFragment(window.location.hash);
  if (opened) {
    sessionStorage.setItem(KEY, opened.token);
    history.replaceState(null, '', `#${opened.route}`);
  }
  // The same tab opened again with a new token (the server was restarted).
  window.addEventListener('hashchange', () => parseOpenFragment(window.location.hash) && window.location.reload());
  return sessionStorage.getItem(KEY) ?? undefined;
}
