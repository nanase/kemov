import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createCommentVNode, h } from 'vue';

import { getChannels, getLive } from '@/lib/api';
import SiteShell from '@/shell/SiteShell.vue';

vi.mock('@/lib/api', () => ({ getLive: vi.fn(), getChannels: vi.fn() }));
// Its picture is a file of public/, which only a server can find.
vi.mock('@/parts/ThumbnailFallback.vue', () => ({ default: { template: '<i></i>' } }));

/** Who announces what is on air: the shell, unless the page does it itself. */

let wrapper: VueWrapper | null = null;

function answer(staleSeconds: number) {
  const freshness = { state: staleSeconds > 60 ? ('stale' as const) : ('fresh' as const), staleSeconds };
  const stream = { state: 'live', channelId: 'UC1', videoId: 'v1', title: 'on air now' };
  const channel = { channelId: 'UC1', name: 'a member', thumbnailUrl: null, color: { key: '#336699' } };

  vi.mocked(getLive).mockResolvedValue({ data: { streams: [stream] }, freshness } as never);
  vi.mocked(getChannels).mockResolvedValue({ data: { channels: [channel] }, freshness } as never);
}

async function open(announcements?: () => unknown) {
  wrapper = mount(SiteShell, {
    props: { page: 'members', title: 'a page' },
    slots: announcements === undefined ? {} : { announcements: announcements as never },
  });
  await flushPromises();

  return wrapper.get('.shell-hero');
}

beforeEach(() => {
  vi.mocked(getLive).mockReset();
  answer(0);
});

afterEach(() => wrapper?.unmount());

describe('the announcements of the shell', () => {
  it('are shown on a page that gives none of its own', async () => {
    expect((await open()).text()).toContain('on air now');
  });

  it('are left out where the page gives its own, even with nothing in them', async () => {
    const hero = await open(() => [createCommentVNode('v-if')]);

    expect(getLive).not.toHaveBeenCalled();
    expect(hero.text()).toBe('');
  });

  it('give way to those of the page', async () => {
    expect((await open(() => [h('p', 'its own')])).text()).toBe('its own');
    expect(getLive).not.toHaveBeenCalled();
  });

  it('say nothing when the answer is too old to say what is on air', async () => {
    answer(3600);
    expect((await open()).text()).toBe('');
  });

  it('go once the answer they are from has grown too old, before the next is asked for', async () => {
    vi.useFakeTimers();

    try {
      answer(500);

      const hero = await open();
      expect(hero.text()).toContain('on air now');

      await vi.advanceTimersByTimeAsync(150_000);
      expect(getLive).toHaveBeenCalledOnce();
      expect(hero.text()).toBe('');
    } finally {
      vi.useRealTimers();
    }
  });
});
