import { createMemoryHistory, createRouter } from 'vue-router';

import { lazyPage, PageLoadError, reloadWhenPageFails, type PageReload } from '@/admin/lib/page-load';

/** What the browser throws for a screen's file that is gone: the import is refused. */
const gone = (): Promise<never> => Promise.reject(new TypeError('Failed to fetch dynamically imported module'));
const Shown = { render: () => null };
/** Whether the screen at `/` refuses to be left, as an edit panel with changes does when the answer is no. */
let refuseLeaving = false;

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
  refuseLeaving = false;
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
      { path: '/closed', component: Shown, beforeEnter: () => false },
      { path: '/to-shown', component: Shown, beforeEnter: () => '/shown' },
      { path: '/to-gone', component: Shown, beforeEnter: () => '/gone' },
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

  // What onBeforeRouteLeave adds for a mounted edit panel (lib/unsaved-guard.ts); nothing is mounted here.
  router
    .getRoutes()
    .find((record) => record.path === '/')!
    .leaveGuards.add(() => !refuseLeaving);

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

  test('pressing the screen already open while another is read keeps the open one', async () => {
    const { router, assign } = openPage();

    await press(router, '/shown');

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

  test('an error that is not a file that could not be read loads nothing, and is still logged', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { router, assign } = openPage();

    await press(router, '/refused');

    expect(assign).not.toHaveBeenCalled();
    expect(logged).toHaveBeenCalledWith(expect.objectContaining({ message: 'a guard’s own error' }));
    logged.mockRestore();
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
    let writes: Promise<void>;
    const writesSettled = () => writes;

    beforeEach(() => {
      writes = new Promise<void>((resolve) => (land = resolve));
    });

    /** Lands the writes, and lets what waited on them go ahead. */
    async function landWrites(): Promise<void> {
      land();
      await new Promise((resolve) => setTimeout(resolve));
    }

    test('waits for it to land, then loads the page again', async () => {
      const { router, assign } = openPage({ writesSettled });

      await press(router, '/gone');

      expect(assign).not.toHaveBeenCalled();

      await landWrites();

      expect(assign).toHaveBeenCalledExactlyOnceWith('/gone');
    });

    test('going offline meanwhile calls the load off', async () => {
      let online = true;
      const { router, assign } = openPage({ writesSettled, online: () => online });

      await press(router, '/gone');
      online = false;
      await landWrites();

      expect(assign).not.toHaveBeenCalled();
    });

    // Each way the navigation asked for next can end: only the one asked for last is loaded again.
    describe('a navigation asked for meanwhile', () => {
      test('that goes through calls the load off', async () => {
        const { router, assign } = openPage({ writesSettled });

        await press(router, '/gone');
        await press(router, '/shown');
        await landWrites();

        expect(assign).not.toHaveBeenCalled();
        expect(router.currentRoute.value.path).toBe('/shown');
      });

      test('whose screen is still being read calls the load off', async () => {
        const { router, assign } = openPage({ writesSettled });

        await press(router, '/gone');

        const opening = router.push('/slow');

        // Past its guards, and reading its screen's file.
        await new Promise((resolve) => setTimeout(resolve));
        await landWrites();

        expect(assign).not.toHaveBeenCalled();

        readSlow();
        await opening;

        expect(router.currentRoute.value.path).toBe('/slow');
      });

      test('whose own screen cannot be read is the one loaded again', async () => {
        const { router, assign } = openPage({ writesSettled });

        await press(router, '/gone');
        await press(router, '/other-gone');
        await landWrites();

        expect(assign).toHaveBeenCalledExactlyOnceWith('/other-gone');
      });

      test('that leaving refuses (aborted, before beforeEach) calls the load off', async () => {
        const { router, assign } = openPage({ writesSettled });

        // On the screen at `/`, which a navigation then leaves.
        await press(router, '/');
        await press(router, '/gone');
        refuseLeaving = true;
        await press(router, '/shown');
        await landWrites();

        expect(assign).not.toHaveBeenCalled();
        expect(router.currentRoute.value.path).toBe('/');
      });

      test('that a later guard stops (aborted, after beforeEach) calls the load off', async () => {
        const { router, assign } = openPage({ writesSettled });

        await press(router, '/gone');
        await press(router, '/closed');
        await landWrites();

        expect(assign).not.toHaveBeenCalled();
      });

      test('that a guard sends elsewhere calls the load off', async () => {
        const { router, assign } = openPage({ writesSettled });

        await press(router, '/gone');
        await press(router, '/to-shown');
        await landWrites();

        expect(assign).not.toHaveBeenCalled();
        expect(router.currentRoute.value.path).toBe('/shown');
      });

      test('to the screen already open (duplicated) calls the load off', async () => {
        const { router, assign } = openPage({ writesSettled });

        await press(router, '/');
        await press(router, '/gone');
        await press(router, '/');
        await landWrites();

        expect(assign).not.toHaveBeenCalled();
      });

      test('back, through the history, calls the load off', async () => {
        const { router, assign } = openPage({ writesSettled });

        // The first navigation takes the place of the history's first entry: two leave one to go back to.
        await press(router, '/shown');
        await press(router, '/');
        await press(router, '/gone');
        router.back();
        await new Promise((resolve) => setTimeout(resolve));
        await landWrites();

        expect(assign).not.toHaveBeenCalled();
        expect(router.currentRoute.value.path).toBe('/shown');
      });
    });

    test('a navigation asked for just before, which this one overtook before its beforeEach (cancelled), does not call it off', async () => {
      const { router, assign } = openPage({ writesSettled });
      // Asked for in the same turn: the first is overtaken while its leave guards still run.
      const overtaken = router.push('/slow').catch(() => {});
      const failing = router.push('/gone').catch(() => {});

      await overtaken;
      await failing;
      await new Promise((resolve) => setTimeout(resolve));
      await landWrites();

      expect(assign).toHaveBeenCalledExactlyOnceWith('/gone');
    });

    test('a navigation asked for before, which this one overtook (cancelled), does not call it off', async () => {
      const { router, assign } = openPage({ writesSettled });
      const overtaken = router.push('/slow');

      // Past its guards, and reading its screen's file.
      await new Promise((resolve) => setTimeout(resolve));
      await press(router, '/gone');
      readSlow();
      await overtaken;
      await landWrites();

      expect(assign).toHaveBeenCalledExactlyOnceWith('/gone');
    });
  });

  test('a guard that sends to a screen that cannot be read loads the page again at where it was sent', async () => {
    const { router, assign } = openPage();

    await press(router, '/to-gone');

    expect(assign).toHaveBeenCalledExactlyOnceWith('/gone');
  });
});
