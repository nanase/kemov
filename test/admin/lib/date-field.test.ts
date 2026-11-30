import { dateForPrecision, inputTypeFor, latestDateFor } from '@/admin/lib/date-field';

describe('inputTypeFor', () => {
  test('picks a day with a date input, and a month with a month input', () => {
    expect(inputTypeFor('day')).toBe('date');
    expect(inputTypeFor('month')).toBe('month');
  });
});

describe('latestDateFor', () => {
  test('ends at the last day, or month, of 9999', () => {
    expect(latestDateFor('day')).toBe('9999-12-31');
    expect(latestDateFor('month')).toBe('9999-12');
  });
});

describe('dateForPrecision', () => {
  test('cuts a day to its month', () => {
    expect(dateForPrecision('2024-01-30', 'month')).toBe('2024-01');
  });

  test('gives a month no day, since which day is not known', () => {
    expect(dateForPrecision('2024-01', 'day')).toBe('');
  });

  test('keeps a value already of the shape, and an empty one', () => {
    expect(dateForPrecision('2024-01-30', 'day')).toBe('2024-01-30');
    expect(dateForPrecision('2024-01', 'month')).toBe('2024-01');
    expect(dateForPrecision('', 'day')).toBe('');
    expect(dateForPrecision('', 'month')).toBe('');
  });
});
