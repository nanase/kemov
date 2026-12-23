import { chromaHue, pageInk } from '@/lib/pageInk';

describe('chromaHue', () => {
  // The published OKLCH values of the sRGB primaries.
  test.each([
    ['#ff0000', 0.2577, 29.23],
    ['#00ff00', 0.2948, 142.5],
    ['#0000ff', 0.3132, 264.05],
  ])('reads %s', (hex, chroma, hue) => {
    const found = chromaHue(hex);

    expect(found.chroma).toBeCloseTo(chroma, 3);
    expect(found.hue).toBeCloseTo(hue, 1);
  });
});

describe('pageInk', () => {
  test('keeps the hue and brings every colour to the same lightness', () => {
    expect(pageInk('#ff0000', false)).toBe('oklch(0.39 0.110 29.2)');
    expect(pageInk('#0000ff', false)).toBe('oklch(0.39 0.110 264.1)');
  });

  test('is darker in the dark theme', () => {
    expect(pageInk('#ff0000', true)).toBe('oklch(0.3 0.080 29.2)');
  });

  test('does not raise the chroma of a quiet colour', () => {
    const { chroma, hue } = chromaHue('#363241');

    expect(pageInk('#363241', false)).toBe(`oklch(0.39 ${chroma.toFixed(3)} ${hue.toFixed(1)})`);
  });

  test('leaves a grey without a hue', () => {
    expect(pageInk('#808080', false)).toBe('oklch(0.39 0 0)');
  });
});
