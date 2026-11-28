import router from '@/admin/router';

/**
 * The admin site's own router, for a screen whose file a deploy has replaced
 * (#320): pressing it loads the page again at its URL under /admin/. A DOM
 * test only for the browser's own location, storage and network state the
 * router is set up with.
 */

// What the browser throws for a file that is gone: the import is refused.
vi.mock('@/admin/pages/FootprintsPage.vue', () => {
  throw new TypeError('Failed to fetch dynamically imported module');
});

afterEach(() => {
  vi.restoreAllMocks();
});

test('a screen that cannot be read loads the page again at its URL under /admin/', async () => {
  const assign = vi.fn<(href: string) => void>();

  vi.spyOn(window.location, 'assign').mockImplementation((url) => assign(String(url)));

  await router.push('/footprints').catch(() => {});

  await vi.waitFor(() => expect(assign).toHaveBeenCalledExactlyOnceWith('/admin/footprints'));
  expect(sessionStorage.getItem('kemov-admin-page-reload')).toBe('/admin/footprints');
});

// assign() to the URL already open, with a fragment, only scrolls.
test('a screen at the URL already open loads the page again through reload()', async () => {
  const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
  const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {});

  sessionStorage.clear();
  window.history.replaceState(null, '', '/admin/footprints#notes');
  await router.push('/footprints#notes').catch(() => {});

  await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
  expect(assign).not.toHaveBeenCalled();
});
