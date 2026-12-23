import {
  activeMonths,
  barPath,
  barsOf,
  monthFraction,
  runsOf,
  spread,
  yearsOf,
  BAR_SHARE,
  type BarBox,
} from '@/lib/plot';

/**
 * Where a series' bars and its curve go.
 *
 * Shared by the charts on more than one page: every scale here is taken
 * inside the series handed in, which is what keeps a chart from saying
 * anything about a member it was not given (#134, #136).
 */

const BOX: BarBox = { left: 0, right: 40, top: 10, bottom: 110 };

describe('barsOf', () => {
  test('gives a bar per month that has one, inside its own column', () => {
    const bars = barsOf([null, 4, 0, 2], BOX);

    expect(bars.map((bar) => bar.index)).toEqual([1, 3]);
    expect(bars[0]!.width).toBeCloseTo(10 * BAR_SHARE);
    expect(bars[0]!.x + bars[0]!.width / 2).toBeCloseTo(15);
  });

  // Each row is scaled inside itself (#134): the tallest bar fills the row
  // whatever the numbers are, so no two members can be read against each other.
  test("scales to the series' own largest value unless it is given one", () => {
    expect(barsOf([1, 2], BOX)[1]!.height).toBeCloseTo(100);
    expect(barsOf([1000, 2000], BOX)[1]!.height).toBeCloseTo(100);
    expect(barsOf([1, 2], BOX, { scale: 4 })[1]!.height).toBeCloseTo(50);
  });

  test('keeps a small month tall enough to be seen, and a wide one narrow enough to be a bar', () => {
    const bars = barsOf([1, 100_000], { ...BOX, right: 400 }, { widest: 30 });

    expect(bars[0]!.height).toEqual(1);
    expect(bars[1]!.width).toEqual(30);
  });

  test('draws nothing for a series with nothing in it', () => {
    expect(barsOf([null, null], BOX)).toEqual([]);
    expect(barsOf([0, 0], BOX)).toEqual([]);
    expect(barsOf([], BOX)).toEqual([]);
  });
});

describe('barPath', () => {
  const bar = { index: 0, value: 1, x: 2, y: 10, width: 8, height: 20 };

  test('starts and ends at the foot, with rounded upper corners', () => {
    expect(barPath(bar, 3)).toEqual('M2 30V13q0 -3 3 -3H7q3 0 3 3V30Z');
  });

  test('rounds no further than the bar has room for', () => {
    expect(barPath({ ...bar, height: 1, y: 29 }, 3)).toContain('q0 -1 1 -1');
    expect(barPath({ ...bar, width: 2 }, 3)).toContain('q0 -1 1 -1');
  });
});

describe('runsOf', () => {
  // A month nobody read is a hole, so the line stops at it and starts again
  // after it rather than crossing the gap as if the count had been read.
  test('breaks at a month with no reading', () => {
    const runs = runsOf([null, 50, 100, null, 100], BOX);

    expect(runs.map((run) => run.length)).toEqual([2, 1]);
    expect(runs[0]![0]).toEqual({ x: 12, y: 60 });
    expect(runs[0]![1]).toEqual({ x: 20, y: 10 });
  });

  test('has nothing to draw for a series with no readings', () => {
    expect(runsOf([null, null], BOX)).toEqual([]);
    expect(runsOf([], BOX)).toEqual([]);
  });
});

describe('spread', () => {
  test('leaves alone what is far enough apart already', () => {
    expect(spread([10, 40, 90], 20, 0, 100)).toEqual([10, 40, 90]);
  });

  test('pushes a crowd out to both sides of where it belongs', () => {
    expect(spread([50, 50, 50], 20, 0, 100)).toEqual([30, 50, 70]);
  });

  test('stays inside the ends', () => {
    expect(spread([1, 2], 20, 0, 100)).toEqual([0, 20]);
    expect(spread([98, 99], 20, 0, 100)).toEqual([80, 100]);
  });

  test('closes up evenly where there is no room for all of them', () => {
    expect(spread([5, 5, 5, 5, 5], 40, 0, 100)).toEqual([0, 25, 50, 75, 100]);
  });

  test('takes one, and none', () => {
    expect(spread([120], 20, 0, 100)).toEqual([100]);
    expect(spread([], 20, 0, 100)).toEqual([]);
  });
});

describe('activeMonths', () => {
  const months = ['2021-03', '2021-04', '2021-05', '2021-06', '2021-07'];
  const none = [null, null, null, null, null];

  test('runs from the first month of activity to the last, both in it', () => {
    expect(activeMonths(months, '2021-04-26', '2021-06-01', [none])).toEqual({ from: 1, to: 4 });
  });

  test('runs to now for a member who has not finished', () => {
    expect(activeMonths(months, '2021-05-01', null, [none])).toEqual({ from: 2, to: 5 });
  });

  test('takes in a month outside it that has something in it, and not one of zero', () => {
    expect(activeMonths(months, '2021-04-26', '2021-05-21', [none, [0, 0, 3, 0, 1]])).toEqual({ from: 1, to: 5 });
    expect(activeMonths(months, '2021-04-26', '2021-05-21', [[0, 2, 3, 0, 0]])).toEqual({ from: 1, to: 3 });
  });

  test('is the whole axis for a member it knows no month of', () => {
    expect(activeMonths(months, '2030-01-01', null, [none])).toEqual({ from: 0, to: 5 });
  });
});

describe('monthFraction', () => {
  const months = ['2025-12', '2026-01'];

  // Half past midnight in Japan is still the day before in UTC.
  test('reads the month in JST', () => {
    expect(monthFraction(Date.parse('2026-01-01T00:00:00+09:00'), months)).toBeCloseTo(0.5);
    expect(monthFraction(Date.parse('2025-12-16T12:00:00+09:00'), months)).toBeCloseTo(0.25);
  });

  test('stops at the ends of the axis', () => {
    expect(monthFraction(Date.parse('2020-01-01T00:00:00+09:00'), months)).toEqual(0);
    expect(monthFraction(Date.parse('2030-01-01T00:00:00+09:00'), months)).toEqual(1);
    expect(monthFraction(0, [])).toEqual(0);
  });
});

test('yearsOf cuts the axis at the turn of each year', () => {
  expect(yearsOf(['2020-11', '2020-12', '2021-01'])).toEqual([
    { year: '2020', from: 0, to: 2 },
    { year: '2021', from: 2, to: 3 },
  ]);
  expect(yearsOf([])).toEqual([]);
});
