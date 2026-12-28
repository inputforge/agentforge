import type { ITheme } from "@xterm/xterm";

export type ThemeId = "classic" | "forge" | "indigo" | "mono";
export type Scheme = "light" | "dark";
/** What the user picked; `system` follows the OS. */
export type Appearance = Scheme | "system";

/** One value per role token in DESIGN.md. Soft tints, hover and selection derive from these in CSS. */
export interface Palette {
  sidebar: string;
  canvas: string;
  raised: string;
  overlay: string;
  line: string;
  lineStrong: string;
  fgStrong: string;
  fg: string;
  fgMuted: string;
  fgFaint: string;
  accent: string;
  accentHover: string;
  onAccent: string;
  running: string;
  attention: string;
  success: string;
  danger: string;
  /** The `shadow-overlay` value: floating layers only. */
  shadow: string;
}

export interface ThemeDefinition {
  label: string;
  light: Palette;
  dark: Palette;
}

const DARK_SHADOW = "0 8px 24px rgb(0 0 0 / 0.5)";

const DARK_STATUS = {
  attention: "#fbbf24",
  danger: "#f87171",
  success: "#4ade80",
} as const;

const LIGHT_STATUS = {
  attention: "#a84c08",
  danger: "#b91c1c",
  success: "#147239",
} as const;

export const THEMES: Record<ThemeId, ThemeDefinition> = {
  classic: {
    label: "Classic",
    dark: {
      ...DARK_STATUS,
      accent: "#57b2ff",
      accentHover: "#8acbff",
      canvas: "#030303",
      sidebar: "#090909",
      raised: "#101010",
      overlay: "#161616",
      line: "#222222",
      lineStrong: "#363636",
      fgStrong: "#f2f2f2",
      fg: "#d9d9db",
      fgMuted: "#aaaab0",
      fgFaint: "#85858b",
      onAccent: "#071627",
      running: "#ce9bff",
      success: "#41d6a1",
      shadow: DARK_SHADOW,
    },
    light: {
      ...LIGHT_STATUS,
      accent: "#0066bd",
      accentHover: "#035297",
      canvas: "#ffffff",
      sidebar: "#f8f8f8",
      raised: "#fbfbfb",
      overlay: "#ffffff",
      line: "#e8e8e9",
      lineStrong: "#d1d1d4",
      fgStrong: "#141415",
      fg: "#29292b",
      fgMuted: "#606064",
      fgFaint: "#797980",
      onAccent: "#ffffff",
      running: "#8638bc",
      success: "#087656",
      shadow: "0 8px 24px rgb(0 0 0 / 0.08)",
    },
  },
  forge: {
    dark: {
      ...DARK_STATUS,
      accent: "#67e8f9",
      accentHover: "#a5f3fc",
      canvas: "#151413",
      fg: "#e4dfd6",
      fgFaint: "#77726b",
      fgMuted: "#a39d93",
      fgStrong: "#f5f0e8",
      line: "#2a2826",
      lineStrong: "#3a3734",
      onAccent: "#0b1a1c",
      overlay: "#252321",
      raised: "#1d1c1a",
      running: "#a78bfa",
      shadow: DARK_SHADOW,
      sidebar: "#0f0e0d",
    },
    label: "Forge",
    light: {
      ...LIGHT_STATUS,
      accent: "#0e7490",
      accentHover: "#155e75",
      canvas: "#fbfaf8",
      fg: "#2b2825",
      fgFaint: "#88827a",
      fgMuted: "#6b655d",
      fgStrong: "#1c1a17",
      line: "#e6e2dc",
      lineStrong: "#d2ccc4",
      onAccent: "#ffffff",
      overlay: "#ffffff",
      raised: "#ffffff",
      running: "#7c3aed",
      shadow: "0 8px 24px rgb(40 30 20 / 0.12), 0 0 0 1px rgb(40 30 20 / 0.06)",
      sidebar: "#f4f2ee",
    },
  },
  indigo: {
    dark: {
      ...DARK_STATUS,
      accent: "#818cf8",
      accentHover: "#a5b4fc",
      canvas: "#131418",
      fg: "#dfe1e6",
      fgFaint: "#6e727c",
      fgMuted: "#9a9ea8",
      fgStrong: "#f4f5f7",
      line: "#2a2c33",
      lineStrong: "#3a3d45",
      onAccent: "#0f1029",
      overlay: "#23252b",
      raised: "#1b1c21",
      running: "#ee7ce0",
      shadow: DARK_SHADOW,
      sidebar: "#0e0f12",
    },
    label: "Indigo",
    light: {
      ...LIGHT_STATUS,
      accent: "#4f46e5",
      accentHover: "#4338ca",
      canvas: "#fafafb",
      fg: "#24272e",
      fgFaint: "#7f8490",
      fgMuted: "#5f6470",
      fgStrong: "#15171c",
      line: "#e4e6ea",
      lineStrong: "#cfd2d8",
      onAccent: "#ffffff",
      overlay: "#ffffff",
      raised: "#ffffff",
      running: "#ad1a9c",
      shadow: "0 8px 24px rgb(20 24 40 / 0.12), 0 0 0 1px rgb(20 24 40 / 0.06)",
      sidebar: "#f3f4f6",
    },
  },
  mono: {
    dark: {
      ...DARK_STATUS,
      accent: "#f5f5f5",
      accentHover: "#d4d4d4",
      canvas: "#141414",
      fg: "#e5e5e5",
      fgFaint: "#737373",
      fgMuted: "#a3a3a3",
      fgStrong: "#fafafa",
      line: "#2a2a2a",
      lineStrong: "#3b3b3b",
      onAccent: "#111111",
      overlay: "#242424",
      raised: "#1c1c1c",
      running: "#60a5fa",
      shadow: DARK_SHADOW,
      sidebar: "#0d0d0d",
    },
    label: "Mono",
    light: {
      ...LIGHT_STATUS,
      accent: "#171717",
      accentHover: "#404040",
      canvas: "#fcfcfc",
      fg: "#262626",
      fgFaint: "#838383",
      fgMuted: "#5c5c5c",
      fgStrong: "#0a0a0a",
      line: "#e5e5e5",
      lineStrong: "#d4d4d4",
      onAccent: "#ffffff",
      overlay: "#ffffff",
      raised: "#ffffff",
      running: "#1d4ed8",
      shadow: "0 8px 24px rgb(0 0 0 / 0.1), 0 0 0 1px rgb(0 0 0 / 0.05)",
      sidebar: "#f5f5f5",
    },
  },
};

export const THEME_IDS = Object.keys(THEMES) as ThemeId[];

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && value in THEMES;
}

export function paletteFor(theme: ThemeId, scheme: Scheme): Palette {
  return THEMES[theme][scheme];
}

/**
 * The diff highlighter's themes. Both are registered once and `themeType` picks between them,
 * which is how @pierre/diffs switches live; changing `theme` itself needs a new worker pool.
 */
export const DIFF_THEMES = { dark: "pierre-dark", light: "pierre-light" } as const;

// ANSI colours belong to the programs running in the shell, not to the theme, so they only
// vary by scheme — tuned for legibility on that scheme's backgrounds.
const DARK_ANSI = {
  black: "#3a3734",
  blue: "#60a5fa",
  brightBlack: "#77726b",
  brightBlue: "#93c5fd",
  brightCyan: "#a5f3fc",
  brightGreen: "#86efac",
  brightMagenta: "#d8b4fe",
  brightRed: "#fca5a5",
  brightWhite: "#ffffff",
  brightYellow: "#fde68a",
  cyan: "#67e8f9",
  green: "#4ade80",
  magenta: "#c084fc",
  red: "#f87171",
  white: "#e5e5e5",
  yellow: "#fbbf24",
} as const;

const LIGHT_ANSI = {
  black: "#262626",
  blue: "#1d4ed8",
  brightBlack: "#737373",
  brightBlue: "#2563eb",
  brightCyan: "#0891b2",
  brightGreen: "#16a34a",
  brightMagenta: "#9333ea",
  brightRed: "#dc2626",
  brightWhite: "#404040",
  brightYellow: "#ca8a04",
  cyan: "#0e7490",
  green: "#15803d",
  magenta: "#7e22ce",
  red: "#b91c1c",
  white: "#d4d4d4",
  yellow: "#a16207",
} as const;

/** The shell is docked on the sidebar surface, so it takes that as its background. */
export function terminalThemeFor(theme: ThemeId, scheme: Scheme): ITheme {
  const palette = paletteFor(theme, scheme);
  return {
    ...(scheme === "dark" ? DARK_ANSI : LIGHT_ANSI),
    background: palette.sidebar,
    cursor: palette.accent,
    cursorAccent: palette.sidebar,
    foreground: palette.fg,
    selectionBackground: `${palette.accent}40`,
  };
}
