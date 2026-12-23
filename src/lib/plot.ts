/**
 * Where a series' bars and curves go, as plain numbers and path strings.
 *
 * Shared by the charts on more than one page - and returned rather than
 * drawn, so that what a chart says can be checked without rendering it. Every
 * scale is taken inside the one series handed in: nothing here ever sees two
 * members at once, which is how the rule against comparing them (#134, #136)
 * is kept while drawing.
 */

/** How much of a month's column its bar fills. */
export const BAR_SHARE = 0.72;

export interface Bar {
  /** Where the month sits on the axis, in months from its start. */
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  value: number;
}

export interface BarBox {
  left: number;
  right: number;
  /** Where the largest value of the scale is, and where zero is. */
  top: number;
  bottom: number;
}

export interface BarOptions {
  /** The value at the top of the box. The series' own largest when it is not given. */
  scale?: number;
  /** The widest a bar gets, where a few months have the whole width. */
  widest?: number;
}

/**
 * The bars of a series that is counted month by month.
 *
 * A month with no reading and a month of zero both have no bar. They are told
 * apart in words, where the chart is read out: a mark for "nothing was read"
 * would be a mark for something. A month with anything in it keeps a bar tall
 * enough to be seen.
 */
export function barsOf(values: readonly (number | null)[], box: BarBox, options: BarOptions = {}): Bar[] {
  const top = options.scale ?? Math.max(0, ...values.map((value) => value ?? 0));
  const slot = (box.right - box.left) / Math.max(1, values.length);
  const width = Math.min(options.widest ?? Infinity, slot * BAR_SHARE);

  return values.flatMap<Bar>((value, index) => {
    if (value === null || value <= 0 || top <= 0) return [];

    const height = Math.max(1, (value / top) * (box.bottom - box.top));

    return [{ index, x: box.left + slot * index + (slot - width) / 2, y: box.bottom - height, width, height, value }];
  });
}

const px = (value: number) => Number(value.toFixed(2));

/** A bar with its two upper corners rounded, as far as its size allows. */
export function barPath({ x, y, width, height }: Bar, radius: number): string {
  const r = Math.min(radius, height, width / 2);

  return (
    `M${px(x)} ${px(y + height)}V${px(y + r)}q0 ${px(-r)} ${px(r)} ${px(-r)}` +
    `H${px(x + width - r)}q${px(r)} 0 ${px(r)} ${px(r)}V${px(y + height)}Z`
  );
}

export interface CurvePoint {
  x: number;
  y: number;
}

/**
 * The points of a level that is read month by month, in unbroken runs.
 *
 * A month with no reading breaks the run rather than being skipped over: a
 * line drawn straight across the gap would put a reading where there is none.
 */
export function runsOf(values: readonly (number | null)[], box: BarBox): CurvePoint[][] {
  const top = Math.max(1, ...values.map((value) => value ?? 0));
  const slot = (box.right - box.left) / Math.max(1, values.length);
  const runs: CurvePoint[][] = [];
  let run: CurvePoint[] = [];

  values.forEach((value, index) => {
    if (value === null) {
      if (run.length > 0) runs.push(run);
      run = [];

      return;
    }

    run.push({
      x: px(box.left + slot * (index + 0.5)),
      y: px(box.bottom - (value / top) * (box.bottom - box.top)),
    });
  });

  if (run.length > 0) runs.push(run);

  return runs;
}

/**
 * Moves `centers` apart until each is `gap` from the next, and each as little
 * as it can: marks that crowd together are pushed out to both sides of where
 * they belong. `centers` are in order and stay in it. Between `low` and `high`
 * there may not be room for all of them, and then they close up evenly.
 */
export function spread(centers: readonly number[], gap: number, low: number, high: number): number[] {
  const count = centers.length;

  if (count === 0) return [];

  const step = count === 1 ? 0 : Math.min(gap, (high - low) / (count - 1));
  // With each one's place in the queue taken off, being `step` apart is being
  // in order, and the nearest such places are the averages of those that are not.
  const groups: { sum: number; size: number }[] = [];

  centers.forEach((center, index) => {
    let group = { sum: center - index * step, size: 1 };

    while (groups.length > 0 && groups.at(-1)!.sum / groups.at(-1)!.size > group.sum / group.size) {
      const before = groups.pop()!;

      group = { sum: group.sum + before.sum, size: group.size + before.size };
    }

    groups.push(group);
  });

  const last = high - (count - 1) * step;

  return groups
    .flatMap(({ sum, size }) => new Array<number>(size).fill(sum / size))
    .map((place, index) => px(Math.min(last, Math.max(low, place)) + index * step));
}

/** A stretch of the month axis. `from` is in it and `to` is not. */
export interface MonthRange {
  from: number;
  to: number;
}

/**
 * The months a member was active in, as a stretch of the site's month axis.
 *
 * A month outside it that has something in it is taken in as well: a video put
 * out after the end of activity is part of the record, and leaving it out
 * would be the chart saying it is not there.
 */
export function activeMonths(
  months: readonly string[],
  startDate: string,
  endDate: string | null,
  series: readonly (readonly (number | null)[])[],
): MonthRange {
  const start = startDate.slice(0, 7);
  const end = endDate?.slice(0, 7) ?? null;
  const inside = months.flatMap((month, index) =>
    (month >= start && (end === null || month <= end)) || series.some((values) => (values[index] ?? 0) > 0)
      ? [index]
      : [],
  );

  return inside.length === 0 ? { from: 0, to: months.length } : { from: inside[0]!, to: inside.at(-1)! + 1 };
}

/** Where an instant is on a month axis, from 0 at its start to 1 at its end. In JST, as the months are. */
export function monthFraction(ms: number, months: readonly string[]): number {
  if (months.length === 0) return 0;

  const at = new Date(ms + 9 * 60 * 60 * 1000);
  const [year, month] = months[0]!.split('-').map(Number) as [number, number];
  const days = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0)).getUTCDate();
  const within = (at.getUTCDate() - 1 + at.getUTCHours() / 24) / days;
  const index = (at.getUTCFullYear() - year) * 12 + (at.getUTCMonth() + 1 - month);

  return Math.min(1, Math.max(0, (index + within) / months.length));
}

/** One year's stretch of a month axis. */
export interface YearRange extends MonthRange {
  year: string;
}

export function yearsOf(months: readonly string[]): YearRange[] {
  const years: YearRange[] = [];

  months.forEach((month, index) => {
    const year = month.slice(0, 4);

    if (years.at(-1)?.year === year) years.at(-1)!.to = index + 1;
    else years.push({ year, from: index, to: index + 1 });
  });

  return years;
}
