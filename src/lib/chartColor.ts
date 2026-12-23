import { toHsl } from './memberColor';
import { chromaHue } from './pageInk';

/**
 * The colours a chart is drawn in: one member's, or the site's own green for
 * the sum of them.
 *
 * Only the hue is theirs. The lightness is OKLCH's and the same for everybody,
 * so that a bar of one member is as plain to see as a bar of the next.
 */

/** The green the charts of the sum are in. */
const SUM = '#17a58e';

/** The least and the most chroma a colour is given, so that none is grey or glaring. */
const CHROMA = { least: 0.05, most: 0.15 };

function hueOf(color: string | null): { chroma: number; hue: number } {
  const hex = color ?? SUM;

  // A colour with no hue of its own stays grey.
  if (toHsl(hex).saturation === 0) return { chroma: 0, hue: 0 };

  const { chroma, hue } = chromaHue(hex);

  return { chroma: Math.min(CHROMA.most, Math.max(CHROMA.least, chroma)), hue };
}

function oklch(lightness: number, chroma: number, hue: number): string {
  return `oklch(${lightness.toFixed(3)} ${chroma.toFixed(3)} ${hue.toFixed(1)})`;
}

/**
 * The custom properties the charts read: a bar's top and foot, the bar being
 * pointed at, and the ground of the note beside it.
 */
export function chartColors(color: string | null, dark: boolean): Record<string, string> {
  const { chroma, hue } = hueOf(color);

  return {
    '--chart-top': oklch(dark ? 0.8 : 0.66, chroma, hue),
    '--chart-foot': oklch(dark ? 0.54 : 0.42, chroma * 0.85, hue),
    '--chart-on': oklch(dark ? 0.92 : 0.29, chroma * 0.6, hue),
    '--chart-note': oklch(dark ? 0.38 : 0.31, Math.min(chroma, 0.06), hue),
  };
}

/** How many shades `heatShades` returns, the first of them the ground. */
export const HEAT_SHADES = 65;

/**
 * The shades of a heatmap, from its ground to its busiest cell: darker with
 * the count on the light theme, brighter on the dark one.
 */
export function heatShades(color: string | null, dark: boolean): string[] {
  const { chroma, hue } = hueOf(color);

  return Array.from({ length: HEAT_SHADES }, (_, index) => {
    const weight = index / (HEAT_SHADES - 1);
    const lightness = dark ? 0.27 + 0.6 * weight : 0.955 - 0.625 * weight;

    return oklch(lightness, chroma * Math.min(1, 0.12 + weight * 1.6), hue);
  });
}

/**
 * Which shade a cell takes. Rises faster at the quiet end, so an hour that is
 * used once a month is still seen beside one used every week, and never falls
 * back to the ground for a cell with anything in it.
 */
export function heatShade(value: number, peak: number): number {
  if (value <= 0 || peak <= 0) return 0;

  return Math.round((HEAT_SHADES - 1) * (0.08 + 0.92 * Math.min(1, value / peak) ** 0.8));
}
