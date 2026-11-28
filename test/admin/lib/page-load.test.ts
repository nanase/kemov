import { createMemoryHistory, createRouter } from 'vue-router';

import { lazyPage, PageLoadError, reloadWhenPageFails, type PageReload } from '@/admin/lib/page-load';

/** What the browser throws for a screen's file that is gone: the import is refused. */
const gone = (): Promise<never> => Promise.reject(new TypeError('Failed to fetch dynamically imported module'));
const Shown = { render: () => null };

type Storage = ReturnType<PageReload['storage']>;

/** sessionStorage, as a Map. It outlives each page set up on it, as the tab's own does. */
function memoryStorage(): Storage & { values: Map<string, string> } {
  const values = new Map<string, string>();

  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  };
}

let storage: ReturnType<typeof memoryStorage>;
/** Hands `/slow`'s screen over: its file is read only when the test says so. */
let readSlow: () => void;
/** Fails reading `/slow-gone`'s file, when the test says so. */
let failSlow: () => void;

beforeEach(() => {
  storage = memoryStorage();
});

/** One page of the tab: a router of its own, and the loads it asks for. */
function openPage(overrides: Partial<PageReload> = {}) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: Shown },
      { path: '/shown', component: lazyPage(() => Promise.resolve(Shown)) },
      { path: '/gone', component: lazyPage(gone) },
      { path: '/slow', component: lazyPage(() => new Promise((resolve) => (readSlow = () => resolve(Shown)))) },
      {
        path: '/slow-gone',
        component: lazyPage(() => new Promise((_, reject) => (failSlow = () => reject(new TypeError('gone'))))),
      },
      { path: '/other-gone', component: lazyPage(gone) },
      {
        path: '/refused',
        component: Shown,
        beforeEnter: () => {
          throw new Error('a guard’s own error');
        },
      },
    ],
  });
  const assign = vi.fn<(href: string) => void>();

  reloadWhenPageFails(router, {
    assign,
    storage: () => storage,
    online: () => true,
    writesSettled: () => Promise.resolve(),
    ...overrides,
  });

  return { router, assign };
}

/** Navigates to `path`, and lets a load waiting on the writes go ahead. */
async function press(router: ReturnType<typeof openPage>['router'], path: string): Promise<void> {
  await router.push(path).catch(() => {});
  await new Promise((resolve) => setTimeout(resolve));
}

describe('lazyPage', () => {
  test('a file that cannot be read is a PageLoadError, with what the import threw as its cause', async () => {
    const error = await lazyPage(gone)().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(PageLoadError);
    expect((error as PageLoadError).cause).toBeInstanceOf(TypeError);
  });

  test('a file that can be read is handed on as it is', async () => {
    await expect(lazyPage(() => Promise.resolve(Shown))()).resolves.toBe(Shown);
  });
});

describe('reloadWhenPageFails', () => {
  test('loads the page again at the URL of a screen that could not be read', async () => {
    const { router, assign } = openPage();

    await press(router, '/gone');

    expect(assign).toHaveBeenCalledExactlyOnceWith('/gone');
    expect(router.currentRoute.value.path).toBe('/');
  });

  test('the page it loads does not load itself again for the same URL', async () => {
    await press(openPage().router, '/gone');

    const reloaded = openPage();

    await press(reloaded.router, '/gone');

    expect(reloaded.assign).not.toHaveBeenCalled();
  });

  test('the page it loads still loads another URL again', async () => {
    await press(openPage().router, '/gone');

    const reloaded = openPage();

    await press(reloaded.router, '/other-gone');

    expect(reloaded.assign).toHaveBeenCalledExactlyOnceWith('/other-gone');
  });

  test('a screen that could be read forgets the URL, for the next deploy', async () => {
    await press(openPage().router, '/gone');

    const reloaded = openPage();

    await press(reloaded.router, '/shown');
    await press(reloaded.router, '/gone');

    expect(reloaded.assign).toHaveBeenCalledExactlyOnceWith('/gone');
  });

  // The browser asked whether to leave, and was told to stay: the page is the same one.
  test('a load the browser stayed instead of is tried again on the next press', async () => {
    const { router, assign } = openPage();

    await press(router, '/gone');
    await press(router, '/gone');

    expect(assign).toHaveBeenCalledTimes(2);
  });

  test('a page opened afterwards forgets a load the browser stayed instead of', async () => {
    await press(openPage().router, '/gone');
    // Stayed instead; the tab is then opened afresh at some other URL.
    openPage();

    expect(storage.values.size).toBe(0);
  });

  test('a screen that fails after a later one went through loads nothing', async () => {
    const { router, assign } = openPage();
    const failing = router.push('/slow-gone').catch(() => {});

    // Past its guards, and reading its screen's file.
    await new Promise((resolve) => setTimeout(resolve));
    await press(router, '/shown');
    failSlow();
    await failing;
    await new Promise((resolve) => setTimeout(resolve));

    expect(assign).not.toHaveBeenCalled();
    expect(router.currentRoute.value.path).toBe('/shown');
  });

  test('an error that is not a file that could not be read loads nothing', async () => {
    const { router, assign } = openPage();

    await press(router, '/refused');

    expect(assign).not.toHaveBeenCalled();
  });

  test('offline, loads nothing: the read failed for want of a network, not for a deploy', async () => {
    const { router, assign } = openPage({ online: () => false });

    await press(router, '/gone');

    expect(assign).not.toHaveBeenCalled();
  });

  test('with storage refused, loads nothing rather than again and again', async () => {
    const { router, assign } = openPage({
      storage: () => {
        throw new DOMException('blocked', 'SecurityError');
      },
    });

    await press(router, '/gone');

    expect(assign).not.toHaveBeenCalled();
  });

  describe('while a write is on its way', () => {
    let land: () => void;
    const writesSettled = () => new Promise<void>((resolve) => (land = resolve));

    test('waits for it to land, then loads the page again', async () => {
      const { router, assign } = openPage({ writesSettled });

      await press(router, '/gone');

      expect(assign).not.toHaveBeenCalled();

      land();
      await new Promise((resolve) => setTimeout(resolve));

      expect(assign).toHaveBeenCalledExactlyOnceWith('/gone');
    });

    test('going offline meanwhile calls the load off', async () => {
      let online = true;
      const { router, assign } = openPage({ writesSettled, online: () => online });

      await press(router, '/gone');
      online = false;
      land();
      await new Promise((resolve) => setTimeout(resolve));

      expect(assign).not.toHaveBeenCalled();
    });

    test('a screen still being read meanwhile calls the load off', async () => {
      const { router, assign } = openPage({ writesSettled });

      await press(router, '/gone');

      const opening = router.push('/slow');

      // Past its guards, and reading its screen's file.
      await new Promise((resolve) => setTimeout(resolve));
      land();
      await new Promise((resolve) => setTimeout(resolve));

      expect(assign).not.toHaveBeenCalled();

      readSlow();
      await opening;

      expect(router.currentRoute.value.path).toBe('/slow');
    });

    test('a screen opened meanwhile calls the load off', async () => {
      const { router, assign } = openPage({ writesSettled });

      await press(router, '/gone');
      await press(router, '/shown');
      land();
      await new Promise((resolve) => setTimeout(resolve));

      expect(assign).not.toHaveBeenCalled();
      expect(router.currentRoute.value.path).toBe('/shown');
    });
  });
});
