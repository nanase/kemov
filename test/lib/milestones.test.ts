import {
  axisFraction,
  cardPlacement,
  chartSummary,
  countLabel,
  countScale,
  drawStatus,
  labelSides,
  latestLabel,
  majorFigures,
  majorFloor,
  MILESTONE_EMPTY,
  MILESTONE_FAILED,
  MILESTONE_HEADING,
  MILESTONE_WORD,
  milestonesByChannel,
  monthlyEstimates,
  pointName,
  zeroDate,
} from '@/lib/milestones';
import type { SubscriberMilestone } from '@/type/api';

const milestone = (over: Partial<SubscriberMilestone> = {}): SubscriberMilestone => ({
  milestoneId: 1,
  channelId: 'UCaaa',
  datePrecision: 'day',
  reachedDate: '2024-01-30',
  subscriberCount: 20000,
  announcedBy: 'member',
  event: null,
  sources: [],
  ...over,
});

describe('countLabel', () => {
  test.each([
    [10000, '1万'],
    [15000, '1.5万'],
    [20000, '2万'],
    [1230000, '123万'],
    [5000, '5,000'],
    [12345, '12,345'],
    [0, '0'],
  ])('writes %i as %s', (count, label) => {
    expect(countLabel(count)).toEqual(label);
  });
});

describe('milestonesByChannel', () => {
  test("keeps each member's apart, oldest first, a month-precise date in the middle of its month", () => {
    const all = [
      milestone({ milestoneId: 1, reachedDate: '2024-01-20' }),
      milestone({ milestoneId: 2, reachedDate: '2024-01', datePrecision: 'month' }),
      milestone({ milestoneId: 3, reachedDate: '2021-08-28' }),
      milestone({ milestoneId: 4, channelId: 'UCbbb', reachedDate: '2020-01-01' }),
      milestone({ milestoneId: 5, reachedDate: '2024-01-10' }),
    ];

    const byChannel = milestonesByChannel(all);

    expect(byChannel.get('UCaaa')?.map((m) => m.milestoneId)).toEqual([3, 5, 2, 1]);
    expect(byChannel.get('UCbbb')?.map((m) => m.milestoneId)).toEqual([4]);
    expect(byChannel.get('UCccc')).toBeUndefined();
  });
});

describe('axisFraction', () => {
  const months = ['2021-04', '2021-05', '2021-06', '2021-07'];

  test('puts a day at its share of its month', () => {
    expect(axisFraction('2021-05-01', months)).toBeCloseTo((1 + 0.5 / 31) / 4);
    expect(axisFraction('2021-06-30', months)).toBeCloseTo((2 + 29.5 / 30) / 4);
  });

  test('puts a month-precise date in the middle of its month', () => {
    expect(axisFraction('2021-05', months)).toBeCloseTo(1.5 / 4);
  });

  test('holds a date off either end at that end', () => {
    expect(axisFraction('2020-12-31', months)).toEqual(0);
    expect(axisFraction('2021-08-01', months)).toEqual(1);
  });
});

describe('countScale', () => {
  test('runs from zero to a round figure above the largest count', () => {
    expect(countScale(23000)).toEqual({ top: 30000, ticks: [0, 10000, 20000, 30000] });
    expect(countScale(5000)).toEqual({ top: 6000, ticks: [0, 2000, 4000, 6000] });
  });

  test('leaves room above the largest count for its label', () => {
    expect(countScale(20000).top).toBeGreaterThan(20000);
  });
});

describe('monthlyEstimates', () => {
  const months = ['2024-01', '2024-02', '2024-03', '2024-04', '2024-05'];
  const two = [
    milestone({ milestoneId: 1, reachedDate: '2024-02-01', subscriberCount: 1000 }),
    milestone({ milestoneId: 2, reachedDate: '2024-04-01', subscriberCount: 3000 }),
  ];

  // Nothing is known before the first milestone: no bar, not a bar of zero.
  test('has no month before the first milestone', () => {
    expect(monthlyEstimates(two, months, 4000, '2024-05-20', null, null)[0]).toBeNull();
  });

  test('takes a milestone month as known and the months between as interpolated', () => {
    const estimates = monthlyEstimates(two, months, 4000, '2024-05-20', null, null);

    expect(estimates[1]).toEqual({ count: 1000, recorded: true });
    // 2024-03-31 is 59 of the 60 days from 02-01 to 04-01.
    expect(estimates[2]).toEqual({ count: Math.round(1000 + (2000 * 59) / 60), recorded: false });
    expect(estimates[3]).toEqual({ count: 3000, recorded: true });
  });

  test("ends on today's count, reached by a line from the last milestone", () => {
    const estimates = monthlyEstimates(two.slice(0, 1), months, 5000, '2024-05-20', null, null);

    expect(estimates[4]).toEqual({ count: 5000, recorded: true });
    expect(estimates[2]?.recorded).toBe(false);
    expect(estimates[2]!.count).toBeGreaterThan(1000);
    expect(estimates[2]!.count).toBeLessThan(5000);
  });

  // A page left open past the end of a month keeps the old axis for a while.
  // Today's count belongs to today's month, not to the axis's last one.
  test("puts today's count in today's month even when the axis has not reached it", () => {
    const estimates = monthlyEstimates(two, months, 5000, '2024-06-01', null, null);

    expect(estimates[4]?.recorded).toBe(false);
    expect(estimates[4]!.count).toBeGreaterThan(3000);
    expect(estimates[4]!.count).toBeLessThan(5000);
  });

  // Without today's count there is nothing to draw a line towards.
  test("draws nothing after the last milestone when today's count was not read", () => {
    const estimates = monthlyEstimates(two, months, null, '2024-05-20', null, null);

    expect(estimates[3]).toMatchObject({ count: 3000 });
    expect(estimates[4]).toBeNull();
  });

  test('draws nothing after an activity ended', () => {
    const estimates = monthlyEstimates(two, months, 4000, '2024-05-20', '2024-03-15', null);

    expect(estimates.map((e) => e?.recorded ?? null)).toEqual([null, true, false, null, null]);
  });

  test('is all empty without a milestone', () => {
    expect(monthlyEstimates([], months, 4000, '2024-05-20', null, null)).toEqual([null, null, null, null, null]);
    expect(monthlyEstimates([], months, 4000, '2024-05-20', null, '2024-01-10')).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  // The start is where the line comes up from, not a count anyone recorded.
  test('interpolates up from nobody at the start of activity', () => {
    const estimates = monthlyEstimates(two, months, 4000, '2024-05-20', null, '2024-01-10');

    // 2024-01-31 is 21 of the 22 days from 01-10 to 02-01.
    expect(estimates[0]).toEqual({ count: Math.round((1000 * 21) / 22), recorded: false });
    expect(estimates[1]).toEqual({ count: 1000, recorded: true });
  });

  test('starts no earlier than the first milestone when that is on or before the start', () => {
    const early = monthlyEstimates(two, months, 4000, '2024-05-20', null, '2024-02-01');

    expect(early[0]).toBeNull();
    expect(early[1]).toEqual({ count: 1000, recorded: true });
  });
});

describe('majorFloor', () => {
  test.each([
    [0, 0],
    [999, 0],
    [1000, 1000],
    [1999, 1000],
    [2000, 2000],
    [3000, 3000],
    [4999, 3000],
    [5000, 5000],
    [9999, 5000],
    [10000, 10000],
    [15000, 10000],
    [19999, 10000],
    [20000, 20000],
    [123456, 120000],
  ])('puts %i on %i', (count, floor) => {
    expect(majorFloor(count)).toBe(floor);
  });
});

describe('majorFigures', () => {
  const counts = (...values: number[]) =>
    values.map((subscriberCount, i) => milestone({ milestoneId: i + 1, subscriberCount }));

  test('marks a milestone that reaches a round figure the one before it was under', () => {
    expect(majorFigures(counts(800, 1000, 1500, 1999, 2000))).toEqual([null, 1000, null, null, 2000]);
  });

  test('marks a count exactly on a round figure, but not one that stays over it', () => {
    expect(majorFigures(counts(5000, 5000, 5100))).toEqual([5000, null, null]);
  });

  test('takes the largest round figure when one milestone passes several', () => {
    expect(majorFigures(counts(3100, 4802, 5001))).toEqual([3000, null, 5000]);
    expect(majorFigures(counts(9000, 21000))).toEqual([5000, 20000]);
  });

  // Nobody at the start of activity comes before the first milestone, and
  // a member whose first milestone predates it is read the same way.
  test('counts the first milestone up from nobody', () => {
    expect(majorFigures(counts(999))).toEqual([null]);
    expect(majorFigures(counts(12000))).toEqual([10000]);
  });

  test('marks only the first milestone to reach a round figure, not one reaching it again after a fall', () => {
    expect(majorFigures(counts(5010, 4990, 5020))).toEqual([5000, null, null]);
    expect(majorFigures(counts(10200, 9800, 10100, 20000))).toEqual([10000, null, null, 20000]);
  });

  test('has nothing for no milestones', () => {
    expect(majorFigures([])).toEqual([]);
  });
});

describe('zeroDate', () => {
  test('starts the line from nobody on the start of activity', () => {
    expect(zeroDate([milestone({ reachedDate: '2023-03-11' })], '2022-09-01')).toBe('2022-09-01');
  });

  test('adds nothing when the first milestone is on or before the start', () => {
    expect(zeroDate([milestone({ reachedDate: '2022-09-01' })], '2022-09-01')).toBeNull();
    expect(zeroDate([milestone({ reachedDate: '2022-08-20' })], '2022-09-01')).toBeNull();
  });

  // A month-precise date sits in the middle of its month, as on the axis.
  test('places a month-precise first milestone in the middle of its month', () => {
    const inMonth = [milestone({ reachedDate: '2022-09', datePrecision: 'month' })];

    expect(zeroDate(inMonth, '2022-09-01')).toBe('2022-09-01');
    expect(zeroDate(inMonth, '2022-09-20')).toBeNull();
  });

  test('adds nothing for a member with no milestones', () => {
    expect(zeroDate([], '2022-09-01')).toBeNull();
  });
});

describe('labelSides', () => {
  test('puts a label that would crowd the last one above it below instead', () => {
    expect(labelSides([0.1, 0.12, 0.5, 0.51, 0.52], 0.05)).toEqual(['above', 'below', 'above', 'below', 'below']);
  });
});

describe('cardPlacement', () => {
  test('opens towards the middle of the chart', () => {
    expect(cardPlacement(0.2, 0.2)).toEqual({ left: 'max(0px, calc(20.000% - 18px))', top: 'calc(20.000% + 12px)' });
    expect(cardPlacement(0.9, 0.8)).toEqual({
      right: 'max(0px, calc(10.000% - 18px))',
      bottom: 'calc(20.000% + 12px)',
    });
    expect(cardPlacement(0.9, null)).toMatchObject({ top: 'calc(50% + 12px)' });
  });
});

describe('what is read out', () => {
  test('names a point by its date, count and who announced it', () => {
    expect(
      pointName(milestone({ reachedDate: '2022-11-03', subscriberCount: 15000, announcedBy: 'listener' })),
    ).toEqual('2022-11-03 1.5万人 リスナーの投稿');
  });

  // #318: the owner's call - the public site shows it just as a listener's post.
  test('names a point read off the channel page as a listener post', () => {
    expect(
      pointName(milestone({ reachedDate: '2026-11-28', subscriberCount: 150000, announcedBy: 'channel_page' })),
    ).toEqual('2026-11-28 15万人 リスナーの投稿');
  });

  test('sums a chart up by whose, how many and the newest', () => {
    const list = [milestone({ reachedDate: '2021-08-28', subscriberCount: 5000 }), milestone()];

    expect(chartSummary('シマハイイロギツネ', list)).toEqual(
      `シマハイイロギツネの登録者数の${MILESTONE_WORD} 2 件。最新は 2024-01-30 の 2万人`,
    );
    expect(chartSummary('シマハイイロギツネ', [])).toBeNull();
  });

  // Every sentence that names a milestone is made from one word, so that
  // changing what the site calls it is one change (#225).
  test('says the milestone in the one word the site uses', () => {
    expect(MILESTONE_EMPTY).toEqual(`${MILESTONE_WORD}の記録はまだありません`);
    expect(MILESTONE_FAILED).toEqual(`${MILESTONE_WORD}の記録を取得できませんでした`);
    expect(MILESTONE_HEADING).toEqual(`登録者数の${MILESTONE_WORD}`);
  });

  test('notes the newest milestone under the count on the member page', () => {
    expect(latestLabel(milestone())).toEqual(`最新の${MILESTONE_WORD} 2万人 ・ 2024-01-30`);
    expect(latestLabel(milestone({ reachedDate: '2023-06', subscriberCount: 15000 }))).toEqual(
      `最新の${MILESTONE_WORD} 1.5万人 ・ 2023-06`,
    );
  });

  // With no month axis a milestone has nowhere to go, but a member with none
  // has nothing to place, and "nothing recorded" is still true.
  test('holds a chart back for a missing month axis only when it has milestones to place', () => {
    expect(drawStatus('ready', 0, 2)).toBe('loading');
    expect(drawStatus('ready', 0, 0)).toBe('ready');
    expect(drawStatus('ready', 60, 2)).toBe('ready');
    expect(drawStatus('failed', 0, 2)).toBe('failed');
  });
});
