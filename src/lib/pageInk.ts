import { toHsl } from './memberColor';

/**
 * The colour the top of a page is drawn in: the navigation, and the veil over
 * the pictures behind it.
 *
 * White text sits on it, so every colour is brought to one lightness and only
 * the hue is its own. The lightness is OKLCH's rather than HSL's: at one HSL
 * lightness a yellow is far brighter than a blue, and the white on it would
 * read well for some members and badly for others.
 */

/** The lightness and the most chroma, for the light theme and the dark one. */
const LIGHT = { lightness: 0.39, chroma: 0.11 };
const DARK = { lightness: 0.3, chroma: 0.08 };

function toLinear(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

/** The chroma and the hue in degrees of a `#rrggbb` colour, in OKLCH. */
export function chromaHue(hex: string): { chroma: number; hue: number } {
  const [r, g, b] = [1, 3, 5].map((at) => toLinear(parseInt(hex.slice(at, at + 2), 16) / 255)) as [
    number,
    number,
    number,
  ];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;

  return { chroma: Math.hypot(a, bb), hue: ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360 };
}

/** A member's colour as the ground for the top of their page. */
export function pageInk(hex: string, dark: boolean): string {
  const { chroma, hue } = chromaHue(hex);
  const { lightness, chroma: most } = dark ? DARK : LIGHT;

  // A colour with no hue of its own stays grey.
  if (toHsl(hex).saturation === 0) return `oklch(${lightness} 0 0)`;

  return `oklch(${lightness} ${Math.min(chroma, most).toFixed(3)} ${hue.toFixed(1)})`;
}
