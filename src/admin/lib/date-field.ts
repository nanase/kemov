/**
 * The date fields of the admin site (#319): each opens the browser's own
 * picker when pressed, and holds the value in the shape the worker takes -
 * `YYYY-MM-DD`, or `YYYY-MM` where only the month is known. Kept apart from
 * DateField.vue so it can be tested without touching the DOM.
 */

/** How exactly a date is known: the columns' own `date_precision`. */
export type DatePrecision = 'day' | 'month';

/** The `type` of the browser's input that picks a date of `precision`. */
export function inputTypeFor(precision: DatePrecision): 'date' | 'month' {
  return precision === 'month' ? 'month' : 'date';
}

/** The latest date the input of `precision` takes: the worker's dates have four-digit years. */
export function latestDateFor(precision: DatePrecision): string {
  return precision === 'month' ? '9999-12' : '9999-12-31';
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;

/**
 * `value` once the date is known only as exactly as `precision`: a day cut to
 * its month, and a month given no day, since which day is not known. The
 * input of the other type could not show either: a browser shows a value not
 * of its own shape as empty, and keeps it.
 *
 * For the screen to apply as the precision is chosen, and only then: a
 * precision that comes in with a refetch is not a choice to change the date
 * typed beside it.
 */
export function dateForPrecision(value: string, precision: string): string {
  if (precision === 'month') return DAY.test(value) ? value.slice(0, 7) : value;

  return MONTH.test(value) ? '' : value;
}
