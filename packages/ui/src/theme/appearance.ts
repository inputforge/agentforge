import { isThemeId, paletteFor } from "./themes";
import type { Appearance, Palette, Scheme, ThemeId } from "./themes";

const PREFERENCE_KEY = "agentforge.appearance";

export interface AppearancePreference {
  theme: ThemeId;
  appearance: Appearance;
}

const DEFAULT_PREFERENCE: AppearancePreference = { appearance: "system", theme: "classic" };

function isAppearance(value: unknown): value is Appearance {
  return value === "system" || value === "light" || value === "dark";
}

export function loadAppearancePreference(): AppearancePreference {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(PREFERENCE_KEY) ?? "null");
    if (stored && typeof stored === "object") {
      const { theme, appearance } = stored as Record<string, unknown>;
      return {
        appearance: isAppearance(appearance) ? appearance : DEFAULT_PREFERENCE.appearance,
        theme: isThemeId(theme) ? theme : DEFAULT_PREFERENCE.theme,
      };
    }
  } catch {
    // Unreadable storage falls back to the default look.
  }
  return DEFAULT_PREFERENCE;
}

export function saveAppearancePreference(preference: AppearancePreference): void {
  try {
    localStorage.setItem(PREFERENCE_KEY, JSON.stringify(preference));
  } catch {
    // The preference is a convenience; losing it only resets the look next launch.
  }
}

const systemDark = () => window.matchMedia("(prefers-color-scheme: dark)");

export function resolveScheme(appearance: Appearance): Scheme {
  if (appearance !== "system") return appearance;
  return systemDark().matches ? "dark" : "light";
}

/** Calls `onChange` when the OS switches between light and dark. Returns the unsubscribe. */
export function watchSystemScheme(onChange: () => void): () => void {
  const query = systemDark();
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

const VARIABLES: Record<keyof Palette, string> = {
  accent: "--af-accent",
  accentHover: "--af-accent-hover",
  attention: "--af-attention",
  canvas: "--af-canvas",
  danger: "--af-danger",
  fg: "--af-fg",
  fgFaint: "--af-fg-faint",
  fgMuted: "--af-fg-muted",
  fgStrong: "--af-fg-strong",
  line: "--af-line",
  lineStrong: "--af-line-strong",
  onAccent: "--af-on-accent",
  overlay: "--af-overlay",
  raised: "--af-raised",
  running: "--af-running",
  shadow: "--af-shadow",
  sidebar: "--af-sidebar",
  success: "--af-success",
};

/** Writes the palette to `<html>`, where index.css maps it onto the role tokens. */
export function applyTheme(theme: ThemeId, scheme: Scheme): void {
  const root = document.documentElement;
  const palette = paletteFor(theme, scheme);
  for (const [role, variable] of Object.entries(VARIABLES) as [keyof Palette, string][]) {
    root.style.setProperty(variable, palette[role]);
  }
  // Native scrollbars, form controls and the caret follow `color-scheme`.
  root.style.colorScheme = scheme;
  root.dataset.scheme = scheme;
}
