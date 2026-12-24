import { mount } from '@vue/test-utils';
import { ref } from 'vue';

import HourHeatmap from '@/members/parts/HourHeatmap.vue';
import GaugePanel from '@/members/parts/GaugePanel.vue';
import MonthPanel from '@/members/parts/MonthPanel.vue';
import type { MemberStream, WindowTotals } from '@/members/model';
import MonthBars from '@/parts/MonthBars.vue';
import MonthChart from '@/stats/parts/MonthChart.vue';
import type { ChannelMonths } from '@/type/api';

/**
 * What the charts of the statistics and member pages say, to a pointer, to a
 * keyboard and to a reader who cannot see them. Where the marks go is
 * test/lib/plot.test.ts.
 */

// Nothing is laid out here, and a chart draws nothing until it has a size.
vi.mock('@/lib/useElementSize', () => ({ useElementSize: () => ({ width: ref(640), height: ref(240) }) }));

const MONTHS = ['2025-11', '2025-12', '2026-01', '2026-02'];

/** Moves a pointer to a share of the chart's width, which is laid out from 100px. */
async function pointAt(chart: ReturnType<typeof mount>, share: number, type = 'pointermove', pointerType = 'mouse') {
  const element = chart.element as HTMLElement;

  element.getBoundingClientRect = () => new DOMRect(100, 0, 800, 300);
  element.dispatchEvent(
    new PointerEvent(type, { clientX: 100 + 800 * share, clientY: 100, pointerType, bubbles: true }),
  );
  await chart.vm.$nextTick();
}

describe('MonthBars', () => {
  const props = {
    months: MONTHS,
    values: [3, null, 0, 12],
    label: '本数の月ごとの推移',
    write: (value: number | null) => (value === null ? '記録なし' : `${value} 本`),
    tick: String,
    dark: false,
    run: 'a',
  };

  test('is one picture where nothing in it can be pressed', () => {
    const chart = mount(MonthBars, { props });

    expect(chart.attributes('role')).toBe('img');
    expect(chart.attributes('aria-label')).toBe('本数の月ごとの推移');
    expect(chart.findAll('button')).toHaveLength(0);
  });

  test('has no bar for a month of nothing or of no reading', () => {
    expect(mount(MonthBars, { props }).findAll('.bar')).toHaveLength(2);
  });

  // The two look the same on the chart, so the note is where they differ.
  test('tells a month of no reading from a month of nothing under the pointer', async () => {
    const chart = mount(MonthBars, { props });

    await pointAt(chart, 0.4);
    expect(chart.find('.chart-note').text()).toContain('2025年12月');
    expect(chart.find('.chart-note').text()).toContain('記録なし');

    await pointAt(chart, 0.6);
    expect(chart.find('.chart-note').text()).toContain('2026年1月');
    expect(chart.find('.chart-note').text()).toContain('0 本');
  });

  test('writes the largest value over its bar, except while the note says it', async () => {
    const chart = mount(MonthBars, { props });

    expect(chart.find('.peak').text()).toBe('12');

    await pointAt(chart, 0.9);
    expect(chart.find('.chart-note').text()).toContain('12 本');
    expect(chart.find('.peak').exists()).toBe(false);
  });

  test('marks whole numbers on the scale where only whole numbers are counted', () => {
    const marks = (values: number[]) =>
      mount(MonthBars, { props: { ...props, values, faces: undefined } })
        .findAll('text.axis[text-anchor="end"]')
        .map((mark) => mark.text());

    expect(marks([0, 0, 1, 0])).toEqual(['0', '1', '2']);
    expect(marks([0, 0, 0.9, 0])).toContain('0.5');
  });

  test('drops the note when the mouse leaves, and keeps it when a finger does', async () => {
    const chart = mount(MonthBars, { props });

    await pointAt(chart, 0.9, 'pointerdown', 'touch');
    await pointAt(chart, 0.9, 'pointerleave', 'touch');
    expect(chart.find('.chart-note').exists()).toBe(true);

    await pointAt(chart, 0.9, 'pointerleave');
    expect(chart.find('.chart-note').exists()).toBe(false);
  });

  test('drops the note when another series is drawn', async () => {
    const chart = mount(MonthBars, { props });

    await pointAt(chart, 0.9);
    await chart.setProps({ run: 'b' });
    expect(chart.find('.chart-note').exists()).toBe(false);
  });

  test('stands the members who made their debut in one month in one pile', () => {
    const face = (id: string) => ({ id, name: id, avatar: null, color: null });
    const chart = mount(MonthBars, {
      props: {
        ...props,
        faces: new Map([
          [3, [face('c')]],
          [0, [face('a'), face('b')]],
        ]),
      },
    });

    expect(chart.findAll('.stem')).toHaveLength(2);
    expect(chart.findAll('.face')).toHaveLength(3);
  });
});

describe('the record chart of the statistics page', () => {
  const face = (name: string) => ({ id: name, name, avatar: null, color: null });
  const mountChart = (faces: Map<number, ReturnType<typeof face>[]>) =>
    mount(MonthChart, {
      props: {
        months: MONTHS,
        values: [3, null, 0, 12],
        series: { id: 'count', label: '配信・動画', unit: '本' } as never,
        faces,
        subject: 'a',
        dark: false,
      },
    });

  test('puts every month in a table, a month of no reading among them', () => {
    const chart = mountChart(new Map());
    const table = chart.find('table').text();

    expect(chart.findAll('table tbody tr')).toHaveLength(4);
    expect(table).toContain('記録なし');
    expect(table).toContain('12 本');
  });

  test('says how many streams a month leaves out, in the readout and in the table', () => {
    const chart = mount(MonthChart, {
      props: {
        months: MONTHS,
        values: [3, null, 0, 12],
        unread: [0, 4, 0, 1],
        series: { id: 'chat', label: 'チャット数', unit: '件' } as never,
        faces: new Map(),
        subject: 'a',
        dark: false,
      },
    });

    expect(chart.find('.readout').text()).toMatch(/12 件（未取得 1 本）$/);
    expect(chart.findAll('table td').map((cell) => cell.text())).toEqual([
      '3 件',
      '記録なし、未取得 4 本',
      '0 件',
      '12 件、未取得 1 本',
    ]);
  });

  test('names the faces over the chart in the table, except one member on their own', () => {
    const rows = (faces: Parameters<typeof mountChart>[0]) => mountChart(faces).findAll('table td');

    expect(rows(new Map([[0, [face('甲'), face('乙')]]]))[0]!.text()).toBe('3 本、甲・乙のデビュー');
    expect(rows(new Map([[0, [face('甲')]]]))[0]!.text()).toBe('3 本');
  });
});

describe('the monthly panel of the member page', () => {
  const months = ['2025-10', ...MONTHS, '2026-03'];
  const row = {
    channelId: 'a',
    streams: [0, 3, null, 0, 12, 0],
    videos: [0, 1, null, 0, 0, 0],
    shorts: [0, 0, null, 0, 0, 0],
    streamSeconds: [0, 3600, null, 0, 7200, 0],
    chatMessages: [0, 5, null, 0, 6, 0],
    chatUniqueUsers: [0, 5, null, 0, 6, 0],
    chatStreams: [0, 3, 0, 0, 10, 0],
    chatMissing: [0, 0, 4, 0, 2, 0],
    views: [0, 5, null, 0, 6, 0],
  } as unknown as ChannelMonths;
  const mountPanel = () =>
    mount(MonthPanel, {
      attachTo: document.body,
      props: {
        months,
        active: { from: 1, to: 5 },
        row,
        series: 'streams',
        missing: false,
        milestones: [],
        milestoneStatus: 'ready' as never,
        now: null,
        today: '2026-03-10',
        name: 'けもの',
        start: '2025-11-01',
        color: null,
        dark: false,
      },
    });

  test('has a button for each month the member was active in, and one tab stop', () => {
    const panel = mountPanel();
    const buttons = panel.findAll('.months button');

    expect(panel.find('.month-bars').attributes('role')).toBe('group');
    expect(buttons.map((button) => button.attributes('aria-label'))).toEqual([
      '2025-11 4',
      '2025-12 記録がありません',
      '2026-01 0',
      '2026-02 12',
    ]);
    expect(buttons.filter((button) => button.attributes('tabindex') === '0')).toHaveLength(1);
    panel.unmount();
  });

  // #342: what a sum of chat leaves out is said wherever the sum is.
  test('says how many streams a month of chat leaves out', async () => {
    const panel = mountPanel();
    const names = () => panel.findAll('.months button').map((button) => button.attributes('aria-label'));

    expect(panel.find('.mv-read').text()).toContain('チャット 6（未取得 2 本）');
    expect(names()[3]).toBe('2026-02 12');

    await panel.setProps({ series: 'chat' });
    expect(names()).toEqual([
      '2025-11 5',
      '2025-12 記録がありません、未取得 4 本',
      '2026-01 0',
      '2026-02 6、未取得 2 本',
    ]);

    await pointAt(panel.findComponent(MonthBars) as never, 0.95);
    expect(panel.find('.chart-note').text()).toContain('未取得 2 本');
    await pointAt(panel.findComponent(MonthBars) as never, 0.1);
    expect(panel.find('.chart-note').text()).not.toContain('未取得');
    panel.unmount();
  });

  // The readout is of the site's months and the chart of the member's.
  test('reads out the month the chart is on', async () => {
    const panel = mountPanel();

    expect(panel.find('.mv-read').text()).toContain('2026-02');
    expect(panel.find('.mv-read').text()).toContain('12 本');

    await panel.findAll('.months button')[0]!.trigger('click');
    expect(panel.find('.mv-read').text()).toContain('2025-11');
    expect(panel.find('.mv-read').text()).toContain('4 本');
    panel.unmount();
  });

  // The chart is taken off the page for the milestones, with the pointer still on it.
  test('comes back from the milestones on the month it was left on', async () => {
    const panel = mountPanel();

    await panel.findAll('.months button')[3]!.trigger('click');
    await pointAt(panel.findComponent(MonthBars) as never, 0.1);
    expect(panel.find('.mv-read').text()).toContain('2025-11');

    await panel.setProps({ series: 'milestones' });
    await panel.setProps({ series: 'streams' });
    expect(panel.find('.mv-read').text()).toContain('2026-02');
    expect(panel.find('.chart-note').exists()).toBe(false);
    panel.unmount();
  });

  // The end of activity can arrive with the channels while the months stay as they were.
  test('goes back to the newest month when the months drawn are others, and not before', async () => {
    const panel = mountPanel();

    await panel.findAll('.months button')[2]!.trigger('click');
    await panel.setProps({ active: { from: 1, to: 5 } });
    expect(panel.find('.mv-read').text()).toContain('2026-01');

    await panel.setProps({ active: { from: 1, to: 3 } });
    expect(panel.find('.mv-read').text()).toContain('2025-11');
    expect(panel.findAll('.months button[tabindex="0"]')).toHaveLength(1);
    panel.unmount();
  });

  test('moves by key from the month that has the focus, wherever the pointer is', async () => {
    const panel = mountPanel();
    const chart = panel.findComponent(MonthBars);

    await pointAt(chart as never, 0.95);
    (panel.findAll('.months button')[3]!.element as HTMLElement).focus();

    for (let index = 3; index > 0; index -= 1) {
      await panel.findAll('.months button')[index]!.trigger('keydown', { key: 'ArrowLeft' });
      expect(document.activeElement).toBe(panel.findAll('.months button')[index - 1]!.element);
    }

    expect(panel.find('.mv-read').text()).toContain('2025-11');

    await panel.findAll('.months button')[0]!.trigger('keydown', { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(panel.findAll('.months button')[0]!.element);
    panel.unmount();
  });
});

describe('the hours of the member page', () => {
  /** Two streams on a Monday at 22:00, and one on a Tuesday. */
  const streams = [1, 1, 2].map((day, index) => ({
    videoId: `v${index}`,
    weekMinute: day * 1440 + 22 * 60,
    minutes: 60,
  })) as unknown as MemberStream[];

  test('opens on the busiest cell with no note, and moves from it by key', async () => {
    const panel = mount(HourHeatmap, { props: { streams, step: 60, color: null, dark: false } });
    const map = panel.find('[role="img"]');

    expect(map.attributes('tabindex')).toBe('0');
    expect(panel.find('.mv-read').text()).toContain('月曜 22:00–23:00');
    expect(panel.find('.frame').exists()).toBe(true);
    expect(panel.find('.chart-note').exists()).toBe(false);

    await map.trigger('keydown', { key: 'ArrowDown' });
    expect(panel.find('.mv-read').text()).toContain('火曜 22:00–23:00');
    expect(panel.find('.chart-note').text()).toContain('1 本');

    await panel.setProps({ step: 30 });
    expect(panel.find('.mv-read').text()).toContain('月曜 22:00–22:30');
    expect(panel.find('.chart-note').exists()).toBe(false);
  });
});

describe('the ninety days of the member page', () => {
  const totals = (over: Partial<WindowTotals> = {}): WindowTotals => ({
    count: 4,
    streamCount: 4,
    durationSeconds: 3600,
    durationRated: 4,
    chatMessages: 400,
    chatRated: 4,
    chatMissing: 0,
    chatUsers: 40,
    ...over,
  });
  const changes = (current: WindowTotals, previous: WindowTotals) => {
    const panel = mount(GaugePanel, {
      props: {
        current,
        previous,
        months: null,
        active: { from: 0, to: 0 },
        span: { from: 0, to: 0 },
        window: '',
        missing: false,
      },
    });

    return panel.findAll('.gauge').map((gauge) => `${gauge.find('.value').text()} ${gauge.find('.change').text()}`);
  };

  test('compares the two windows where every chat was read', () => {
    expect(changes(totals({ chatMessages: 200 }), totals())[3]).toBe('200 ▼ −50%');
  });

  // #342: a sum of some of the streams against one of all of them reads as a fall.
  test('says what is missing instead of a change, and only of the chat', () => {
    const drawn = changes(totals({ chatMessages: 200, chatRated: 2, chatMissing: 2 }), totals());

    expect(drawn[0]).toContain('±0%');
    expect(drawn[3]).toBe('200 未取得 2 本');
    expect(drawn[4]).toContain('未取得 2 本');
    expect(drawn[5]).toBe('100.0 未取得 2 本');
  });

  test('has no value where none was read, and no change against days with some missing', () => {
    const none = totals({ chatMessages: 0, chatUsers: 0, chatRated: 0, chatMissing: 4 });

    expect(changes(none, totals())[3]).toBe('— 未取得 4 本');
    expect(changes(totals(), totals({ chatMissing: 1 }))[3]).toBe('400 —');
  });
});
