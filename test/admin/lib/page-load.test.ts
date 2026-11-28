import { createMemoryHistory, createRouter } from 'vue-router';

import { lazyPage, PageLoadError, reloadWhenPageFails, type PageReload } from '@/admin/lib/page-load';

/** What the browser throws for a screen's file that is gone: the import is refused. */
const gone = (): Promise<never> => Promise.reject(new TypeError('Failed to fetch dynamically imported module'));
const Shown = { render: () => null };

/** sessionStorage, as a Map. */
function memoryStorage(): ReturnType<PageReload['storage']> {
  const values = new Map<string, string>();

  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  };
}

function setUp(storage: PageReload['storage'] = () => kept) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: Shown },
      { path: '/shown', component: lazyPage(() => Promise.resolve(Shown)) },
      { path: '/gone', component: lazyPage(gone) },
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

  reloadWhenPageFails(router, { assign, storage });

  return { router, assign };
}

let kept: ReturnType<PageReload['storage']>;

beforeEach(() => {
  kept = memoryStorage();
});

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
    const { router, assign } = setUp();

    await router.push('/gone').catch(() => {});

    expect(assign).toHaveBeenCalledExactlyOnceWith('/gone');
    expect(router.currentRoute.value.path).toBe('/');
  });

  test('loads it again once only for the same URL', async () => {
    const { router, assign } = setUp();

    await router.push('/gone').catch(() => {});
    await router.push('/gone').catch(() => {});

    expect(assign).toHaveBeenCalledOnce();
  });

  test('a screen that could be read forgets the URL, for the next deploy', async () => {
    const { router, assign } = setUp();

    await router.push('/gone').catch(() => {});
    await router.push('/shown');
    await router.push('/gone').catch(() => {});

    expect(assign).toHaveBeenCalledTimes(2);
  });

  test('another URL is loaded again too', async () => {
    const { router, assign } = setUp();

    await router.push('/gone').catch(() => {});
    await router.push('/other-gone').catch(() => {});

    expect(assign.mock.calls).toEqual([['/gone'], ['/other-gone']]);
  });

  test('an error that is not a file that could not be read loads nothing', async () => {
    const { router, assign } = setUp();

    await router.push('/refused').catch(() => {});

    expect(assign).not.toHaveBeenCalled();
  });

  test('with storage refused, loads nothing rather than again and again', async () => {
    const { router, assign } = setUp(() => {
      throw new DOMException('blocked', 'SecurityError');
    });

    await router.push('/gone').catch(() => {});

    expect(assign).not.toHaveBeenCalled();
  });
});
