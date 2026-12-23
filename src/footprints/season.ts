/** The season the page is drawn in, which follows the month being read. */
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';

/** The season of a `YYYY-MM`: spring from March, summer from June, autumn from September, winter from December. */
export function seasonOf(month: string): Season {
  const of = Number(month.slice(5, 7));

  if (of >= 3 && of <= 5) return 'spring';
  if (of >= 6 && of <= 8) return 'summer';
  if (of >= 9 && of <= 11) return 'autumn';

  return 'winter';
}

/** Where one month's frame sits, in the same coordinates as the line it is measured against. */
export interface MonthBox {
  month: string;
  top: number;
  bottom: number;
}

/**
 * The month the reader is on: the one across `line`, or the nearest to it
 * where a year's heading or the filters are. Null when there are no months.
 */
export function monthAt(boxes: readonly MonthBox[], line: number): string | null {
  let nearest: { month: string; distance: number } | null = null;

  for (const { month, top, bottom } of boxes) {
    const distance = Math.max(0, top - line, line - bottom);

    if (nearest === null || distance < nearest.distance) nearest = { month, distance };
  }

  return nearest?.month ?? null;
}
