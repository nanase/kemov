import router from '@/admin/router';

/**
 * The admin site's own router, for a screen whose file a deploy has replaced
 * (#320): pressing it loads the page again at its URL, once. A DOM test only
 * for the history the router keeps in the address bar.
 */

// What the browser throws for a file that is gone: the import is refused.
vi.mock('@/admin/pages/FootprintsPage.vue', () => {
  throw new TypeError('Failed to fetch dynamically imported module');
});

const assign = vi.fn<(href: string) => void>();

beforeEach(() => {
  sessionStorage.clear();
  vi.spyOn(window.location, 'assign').mockImplementation((url) => assign(String(url)));
});

afterEach(() => {
  vi.restoreAllMocks();
  assign.mockClear();
});

test('a screen that cannot be read loads the page again at its URL under /admin/', async () => {
  await router.push('/footprints').catch(() => {});

  expect(assign).toHaveBeenCalledExactlyOnceWith('/admin/footprints');
});

test('loads it again once only, while the file is still gone', async () => {
  await router.push('/footprints').catch(() => {});
  await router.push('/footprints').catch(() => {});

  expect(assign).toHaveBeenCalledOnce();
});
