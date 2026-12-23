import { chartColors, heatShade, heatShades, HEAT_SHADES } from '@/lib/chartColor';

const lightness = (color: string) => Number(color.match(/^oklch\(([\d.]+)/)![1]);
const chroma = (color: string) => Number(color.match(/^oklch\([\d.]+ ([\d.]+)/)![1]);

describe('chartColors', () => {
  // One member's bars must not be easier to see than another's (#134).
  test('gives every hue the same lightness', () => {
    const [yellow, blue] = ['#f6c945', '#3355cc'].map((color) => chartColors(color, false)['--chart-top']!);

    expect(lightness(yellow!)).toEqual(lightness(blue!));
  });

  test('leaves a colour with no hue grey', () => {
    expect(chroma(chartColors('#808080', false)['--chart-top']!)).toEqual(0);
  });

  test('has colours of its own for the sum', () => {
    expect(chartColors(null, false)['--chart-top']).toMatch(/^oklch\(/);
  });
});

describe('heatShades', () => {
  test('darkens with the count on the light theme and brightens on the dark one', () => {
    const [light, dark] = [heatShades('#cc4444', false), heatShades('#cc4444', true)];

    expect(lightness(light[0]!)).toBeGreaterThan(lightness(light.at(-1)!));
    expect(lightness(dark[0]!)).toBeLessThan(lightness(dark.at(-1)!));
    expect(light).toHaveLength(HEAT_SHADES);
  });
});

describe('heatShade', () => {
  test('is the ground only for a cell with nothing in it', () => {
    expect(heatShade(0, 100)).toEqual(0);
    expect(heatShade(0, 0)).toEqual(0);
    expect(heatShade(1, 1_000_000)).toBeGreaterThan(0);
    expect(heatShade(100, 100)).toEqual(HEAT_SHADES - 1);
  });
});
