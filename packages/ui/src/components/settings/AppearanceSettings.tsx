import { clsx } from "clsx";
import { Monitor, Moon, Sun } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useCallback, useMemo } from "react";
import type { ChangeEvent, CSSProperties } from "react";

import { useStore } from "../../store";
import type { Sidebar } from "../../store";
import { THEME_IDS, THEMES } from "../../theme";
import type { Appearance, Palette, ThemeId } from "../../theme";
import { SettingsPanel } from "./SettingsPanel";

const APPEARANCES: { value: Appearance; label: string; icon: LucideIcon }[] = [
  { icon: Monitor, label: "System", value: "system" },
  { icon: Sun, label: "Light", value: "light" },
  { icon: Moon, label: "Dark", value: "dark" },
];

/**
 * A miniature of the app in a theme that may not be the active one, so it reads the
 * theme's palette through local variables instead of the role tokens.
 */
function ThemeSwatch({ palette }: { palette: Palette }) {
  const variables = useMemo(
    () =>
      ({
        "--swatch-accent": palette.accent,
        "--swatch-canvas": palette.canvas,
        "--swatch-faint": palette.fgFaint,
        "--swatch-muted": palette.fgMuted,
        "--swatch-running": palette.running,
        "--swatch-sidebar": palette.sidebar,
      }) as CSSProperties,
    [palette],
  );
  return (
    <span
      aria-hidden="true"
      className="flex h-16 w-full overflow-hidden rounded border border-line bg-(--swatch-canvas)"
      style={variables}
    >
      <span className="flex w-1/3 flex-col gap-1 bg-(--swatch-sidebar) p-2">
        <span className="h-2 rounded bg-(--swatch-accent)/35" />
        <span className="h-2 rounded bg-(--swatch-faint)/40" />
        <span className="h-2 rounded bg-(--swatch-faint)/40" />
      </span>
      <span className="flex flex-1 flex-col gap-1 p-2">
        <span className="h-2 w-2/3 rounded bg-(--swatch-muted)" />
        <span className="h-2 w-1/2 rounded bg-(--swatch-faint)" />
        <span className="mt-auto flex items-center justify-end gap-1">
          <span className="size-2 rounded-full bg-(--swatch-running)" />
          <span className="h-3 w-6 rounded bg-(--swatch-accent)" />
        </span>
      </span>
    </span>
  );
}

function ThemeOption({ id, selected }: { id: ThemeId; selected: boolean }) {
  const setTheme = useStore((s) => s.setTheme);
  const scheme = useStore((s) => s.scheme);
  const choose = useCallback(() => setTheme(id), [setTheme, id]);
  const theme = THEMES[id];
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={choose}
      className={clsx(
        "flex flex-col gap-2 rounded border p-2 text-left text-sm transition-colors",
        selected
          ? "border-accent bg-selected text-fg-strong"
          : "border-line text-fg hover:bg-hover",
      )}
    >
      <ThemeSwatch palette={theme[scheme]} />
      <span className="font-medium">{theme.label}</span>
    </button>
  );
}

function AppearanceOption({
  value,
  label,
  icon: Icon,
  selected,
}: {
  value: Appearance;
  label: string;
  icon: LucideIcon;
  selected: boolean;
}) {
  const setAppearance = useStore((s) => s.setAppearance);
  const choose = useCallback(() => setAppearance(value), [setAppearance, value]);
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={choose}
      className={clsx(
        "-ml-px flex h-8 items-center gap-2 border px-3 text-sm transition-colors first:ml-0 first:rounded-l last:rounded-r",
        selected
          ? "relative border-accent bg-accent-soft text-accent"
          : "border-line-strong text-fg-muted hover:bg-hover hover:text-fg",
      )}
    >
      <Icon size={16} aria-hidden="true" />
      {label}
    </button>
  );
}

function PinOption({ side, label }: { side: Sidebar; label: string }) {
  const pinned = useStore((s) => s.sidebarLayout.pins[side]);
  const setPin = useStore((s) => s.setSidebarPin);
  const change = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setPin(side, event.target.checked),
    [setPin, side],
  );
  return (
    <label className="flex w-fit items-center gap-2 text-sm text-fg">
      <input type="checkbox" className="accent-accent" checked={pinned} onChange={change} />
      {label}
    </label>
  );
}

export function AppearanceSettings() {
  const theme = useStore((s) => s.theme);
  const appearance = useStore((s) => s.appearance);

  return (
    <>
      <SettingsPanel title="Theme" description="Colours for the whole app, the shell and diffs.">
        <div role="radiogroup" aria-label="Theme" className="grid grid-cols-4 gap-3">
          {THEME_IDS.map((id) => (
            <ThemeOption key={id} id={id} selected={id === theme} />
          ))}
        </div>
      </SettingsPanel>
      <SettingsPanel
        title="Appearance"
        description="System follows macOS when it switches between light and dark."
      >
        <div role="radiogroup" aria-label="Appearance" className="inline-flex">
          {APPEARANCES.map((option) => (
            <AppearanceOption
              key={option.value}
              {...option}
              selected={appearance === option.value}
            />
          ))}
        </div>
      </SettingsPanel>
      <SettingsPanel
        title="Sidebars"
        description="Pinned sidebars sit beside the conversation. In a small window they always open over it."
      >
        <div className="flex flex-col gap-3">
          <PinOption side="navigation" label="Pin the navigation sidebar" />
          <PinOption side="right" label="Pin the right panel" />
        </div>
      </SettingsPanel>
    </>
  );
}
