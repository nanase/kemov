import { monthAt, seasonOf } from '@/footprints/season';

describe('seasonOf', () => {
  it.each([
    ['2023-02', 'winter'],
    ['2023-03', 'spring'],
    ['2023-05', 'spring'],
    ['2023-06', 'summer'],
    ['2023-08', 'summer'],
    ['2023-09', 'autumn'],
    ['2023-11', 'autumn'],
    ['2023-12', 'winter'],
  ])('reads %s as %s', (month, season) => {
    expect(seasonOf(month)).toBe(season);
  });
});

describe('monthAt', () => {
  const boxes = [
    { month: '2023-01', top: 0, bottom: 300 },
    { month: '2023-02', top: 400, bottom: 900 },
  ];

  it('takes the month across the line', () => {
    expect(monthAt(boxes, 500)).toBe('2023-02');
  });

  it('takes the nearest where no month is', () => {
    expect(monthAt(boxes, 340)).toBe('2023-01');
    expect(monthAt(boxes, 380)).toBe('2023-02');
    expect(monthAt(boxes, -100)).toBe('2023-01');
  });

  it('has none without months', () => {
    expect(monthAt([], 500)).toBeNull();
  });
});
