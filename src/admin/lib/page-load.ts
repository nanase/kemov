import { isNavigationFailure, NavigationFailureType, type RouteComponent, type Router } from 'vue-router';

import { writesSettled } from './api';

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

/** The URL the page is being loaded again for, kept for the tab only, until the page it loads reads it. */
const RELOADED_KEY = 'kemov-admin-page-reload';

export interface PageReload {
  /** Loads the page at `href`. */
  assign: (href: string) => void;
  /** Where the URL is kept. A function, since reading `window.sessionStorage` itself can throw. */
  storage: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  /** False when the browser knows it is offline: a failed read is then not a deploy, and loading the page would only show the browser's error page. */
  online: () => boolean;
  /** Resolves once no write is on its way (lib/api.ts's `writesSettled`). */
  writesSettled: () => Promise<void>;
}

/**
 * Loads the page again at the URL of a navigation whose screen could not be
 * read - once per URL: the page it loads does not load itself again for the
 * same URL. A navigation that goes through forgets it, so a later deploy is
 * answered the same way. A load the browser was told to stay instead of is
 * not counted, so pressing the screen again tries again.
 *
 * A write on its way is left to land first, so that a 保存 or a 公開 is not
 * cut off; a navigation that goes through meanwhile calls the load off.
 *
 * Storage can be refused (a private window, blocked site data). The page is
 * then not loaded again at all: with nowhere to remember the URL, a file that
 * is really missing would load it again without end.
 */
export function reloadWhenPageFails(router: Router, reload: PageReload = defaultReload()): void {
  // What the load that opened this page was for, read once and cleared, so
  // that a load the browser stayed instead of leaves nothing behind.
  let loadedFor = take(reload);
  // Every navigation, numbered in the order it was asked for: a load goes
  // ahead only for the navigation asked for last. Each is numbered once, at
  // the first hook it reaches.
  //
  // - beforeEach: every navigation that gets that far. A screen's file is
  //   read after it, so every failed read was numbered here. So is a
  //   navigation a later guard stops, redirects (numbered again under its new
  //   target) or cancels, a back or forward, and one whose screen is still
  //   being read.
  // - afterEach: one that ended before beforeEach - the screen already open
  //   pressed again (duplicated), or leaving refused by the edit panel's
  //   guard (aborted).
  //
  // A navigation another overtook (cancelled) is not numbered as it ends,
  // whether before beforeEach or after: the one that overtook it is numbered
  // itself, and numbering this one too would call off the load it asks for.
  let navigation = 0;
  const numbered = new WeakMap<object, number>();

  router.beforeEach((to) => {
    navigation += 1;
    numbered.set(to, navigation);
  });

  router.onError(async (error: unknown, to) => {
    // The router logs a navigation's error only while no listener is set: this one says it instead.
    console.error(error);

    const current = numbered.get(to);

    if (!(error instanceof PageLoadError) || current !== navigation || !reload.online()) return;

    const href = router.resolve(to).href;

    if (loadedFor === href) return;

    await reload.writesSettled();

    // Asked again: the network can go while the writes are on their way.
    if (current !== navigation || !reload.online()) return;

    try {
      reload.storage().setItem(RELOADED_KEY, href);
    } catch {
      return;
    }

    reload.assign(href);
  });

  router.afterEach((to, _from, failure) => {
    if (failure === undefined) loadedFor = null;
    if (
      !numbered.has(to) &&
      (isNavigationFailure(failure, NavigationFailureType.duplicated) ||
        isNavigationFailure(failure, NavigationFailureType.aborted))
    ) {
      navigation += 1;
    }
  });
}

function take(reload: PageReload): string | null {
  try {
    const storage = reload.storage();
    const href = storage.getItem(RELOADED_KEY);

    storage.removeItem(RELOADED_KEY);

    return href;
  } catch {
    return null;
  }
}

function defaultReload(): PageReload {
  return {
    assign: (href) => {
      // To the URL already open, assign() with a fragment only scrolls, and the
      // page is not loaded again; reload() loads it, fragment and all.
      if (new URL(href, window.location.href).href === window.location.href) window.location.reload();
      else window.location.assign(href);
    },
    storage: () => window.sessionStorage,
    online: () => window.navigator.onLine,
    writesSettled,
  };
}
