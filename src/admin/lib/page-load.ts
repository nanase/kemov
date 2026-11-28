import type { RouteComponent, Router } from 'vue-router';

/**
 * What happens when a screen's own file cannot be read (#320).
 *
 * Every screen is a file of its own, read the first time it is opened, and
 * named by a hash of what it holds. A deploy replaces the files, and a tab
 * opened before it still asks for the old names. Without this, the router
 * drops such a navigation without a word: the sidebar is pressed and nothing
 * happens, on every screen not yet opened in that tab.
 *
 * So the screen asked for is opened by loading the page again at its URL,
 * which reads the files of the version deployed now. Once per URL: if the
 * file still cannot be read after that, the navigation is left to fail as
 * before rather than load the page over and over.
 */

/** A screen's file could not be read. Thrown in place of whatever the import threw, so that it is told apart from a guard's error. */
export class PageLoadError extends Error {
  constructor(cause: unknown) {
    super('the screen could not be read', { cause });
    this.name = 'PageLoadError';
  }
}

/** A route's `component` that reads the screen's file, and throws a PageLoadError when it cannot. */
export function lazyPage(load: () => Promise<RouteComponent | { default: RouteComponent }>) {
  return () =>
    load().catch((cause: unknown) => {
      throw new PageLoadError(cause);
    });
}

/** The URL the page was last loaded again for, kept for the tab only. */
const RELOADED_KEY = 'kemov-admin-page-reload';

export interface PageReload {
  /** Loads the page at `href`. */
  assign: (href: string) => void;
  /** Where the URL is kept. A function, since reading `window.sessionStorage` itself can throw. */
  storage: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
}

/**
 * Loads the page again at the URL of a navigation whose screen could not be
 * read, once per URL. A navigation that goes through forgets the URL, so a
 * later deploy is answered the same way.
 *
 * Storage can be refused (a private window, blocked site data). The page is
 * then not loaded again at all: with nowhere to remember the URL, a file that
 * is really missing would load it again without end.
 */
export function reloadWhenPageFails(router: Router, reload: PageReload = defaultReload()): void {
  router.onError((error: unknown, to) => {
    if (!(error instanceof PageLoadError)) return;

    const href = router.resolve(to).href;

    try {
      const storage = reload.storage();

      if (storage.getItem(RELOADED_KEY) === href) return;

      storage.setItem(RELOADED_KEY, href);
    } catch {
      return;
    }

    reload.assign(href);
  });

  router.afterEach((_to, _from, failure) => {
    if (failure !== undefined) return;

    try {
      reload.storage().removeItem(RELOADED_KEY);
    } catch {
      // Nothing was kept there either.
    }
  });
}

function defaultReload(): PageReload {
  return { assign: (href) => window.location.assign(href), storage: () => window.sessionStorage };
}
