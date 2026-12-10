/** The theme rules of DESIGN.md that can be measured: text contrast and hue separation. */

import { THEMES } from "../src/frontend/theme/themes.ts";
import type { Palette } from "../src/frontend/theme/themes.ts";

const SURFACES = ["sidebar", "canvas", "raised", "overlay"] as const;
const STATUSES = ["attention", "danger", "success"] as const;

const MIN_CONTRAST = {
  accent: 4.5,
  attention: 4.5,
  danger: 4.5,
  fg: 7,
  fgFaint: 3,
  fgMuted: 4.5,
  running: 4.5,
  success: 4.5,
} as const;

const MIN_HUE_FROM_ACCENT = 60;
const MIN_HUE_FROM_STATUS = 30;

const channels = (hex: string) =>
  [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255);

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((c) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** HSL hue in degrees; null for a grey, which has none. */
function hue(hex: string): number | null {
  const [r, g, b] = channels(hex);
  const max = Math.max(r, g, b);
  const range = max - Math.min(r, g, b);
  if (range === 0) {
    return null;
  }
  const sextant =
    max === r ? (g - b) / range + 6 : max === g ? (b - r) / range + 2 : (r - g) / range + 4;
  return (sextant % 6) * 60;
}

function hueGap(a: string, b: string): number | null {
  const [x, y] = [hue(a), hue(b)];
  if (x === null || y === null) {
    return null;
  }
  const gap = Math.abs(x - y);
  return Math.min(gap, 360 - gap);
}

function paletteProblems(palette: Palette): string[] {
  const problems: string[] = [];
  const requireContrast = (label: string, text: string, surface: string, min: number) => {
    const ratio = contrast(text, surface);
    if (ratio < min) {
      problems.push(`${label} is ${ratio.toFixed(2)}:1, needs ${min}:1`);
    }
  };
  const requireGap = (a: keyof Palette, b: keyof Palette, min: number) => {
    const gap = hueGap(palette[a], palette[b]);
    if (gap !== null && gap < min) {
      problems.push(`${a} is ${gap.toFixed(0)}° of hue from ${b}, needs ${min}°`);
    }
  };
  for (const [token, min] of Object.entries(MIN_CONTRAST)) {
    for (const surface of SURFACES) {
      const text = palette[token as keyof typeof MIN_CONTRAST];
      requireContrast(`${token} on ${surface}`, text, palette[surface], min);
    }
  }
  requireContrast("onAccent on accent", palette.onAccent, palette.accent, 4.5);
  requireGap("running", "accent", MIN_HUE_FROM_ACCENT);
  for (const status of STATUSES) {
    requireGap("accent", status, MIN_HUE_FROM_STATUS);
    requireGap("running", status, MIN_HUE_FROM_STATUS);
  }
  return problems;
}

export function themeProblems(): string[] {
  return Object.entries(THEMES).flatMap(([id, theme]) =>
    (["light", "dark"] as const).flatMap((scheme) =>
      paletteProblems(theme[scheme]).map((problem) => `theme ${id} ${scheme}: ${problem}`),
    ),
  );
}
