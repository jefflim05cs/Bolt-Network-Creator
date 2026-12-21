/**
 * Keeps the current page in the address bar, so each page has its own
 * address and the browser's back and forward buttons switch pages.
 *
 * The app state stays the single source of truth: the URL only mirrors
 * `page`, and a URL change asks for a page through `commands.showPage`, so
 * its checks still apply. Hash URLs need no server support, which suits a
 * static host such as GitHub Pages.
 */
import type { App } from './index';
import type { Page } from './state';

const NETWORK_HASH = '#/network';

/** The page a URL hash asks for. Anything unknown means the station list. */
export function pageFromHash(hash: string): Page {
  return hash === NETWORK_HASH ? 'network' : 'stations';
}

/** The URL hash for a page. The station list has none. */
export function hashForPage(page: Page): string {
  return page === 'network' ? NETWORK_HASH : '';
}

/** The parts of `window` this module uses, so tests can pass a stand-in. */
export interface PageUrlHost {
  readonly location: { readonly hash: string; readonly pathname: string; readonly search: string };
  readonly history: {
    pushState(data: unknown, unused: string, url: string): void;
    replaceState(data: unknown, unused: string, url: string): void;
  };
  addEventListener(type: 'hashchange', listener: () => void): void;
  removeEventListener(type: 'hashchange', listener: () => void): void;
}

/**
 * Connects the app's page to the URL and returns a function that disconnects
 * it.
 *
 * - On start, and whenever the hash changes, the hash's page is requested.
 * - A page change adds a history entry, so the back button returns to the
 *   previous page.
 * - If a request is refused (the network page while the station checks fail),
 *   the URL is corrected in place to the page actually showing.
 */
export function connectPageToUrl(app: App, host: PageUrlHost = window): () => void {
  const matchUrl = (mode: 'push' | 'replace') => {
    const hash = hashForPage(app.getState().page);
    if (host.location.hash === hash) return;
    const url = host.location.pathname + host.location.search + hash;
    if (mode === 'push') host.history.pushState(null, '', url);
    else host.history.replaceState(null, '', url);
  };

  const onHashChange = () => {
    app.commands.showPage(pageFromHash(host.location.hash));
    matchUrl('replace');
  };

  onHashChange();
  let shown = app.getState().page;
  const unsubscribe = app.subscribe(() => {
    const { page } = app.getState();
    if (page === shown) return;
    shown = page;
    matchUrl('push');
  });
  host.addEventListener('hashchange', onHashChange);

  return () => {
    unsubscribe();
    host.removeEventListener('hashchange', onHashChange);
  };
}
